// 本機離線 STT：呼叫 whisper.cpp 的 whisper-cli（Mac 用 `brew install whisper-cpp`）。
// 音訊不離開電腦；模型檔（例如 ggml-large-v3-turbo.bin）要自己下載。
// Breeze-ASR-25 轉成 ggml 格式後也能用這個 provider。

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { AudioClip, ClipTranscript, SttProvider, TranscribeOptions } from '../types.ts';

const run = promisify(execFile);

export interface WhisperCppConfig {
  modelPath: string;
  binary?: string;
  threads?: number;
  maxClipSec?: number;
}

interface WhisperCppJson {
  result?: { language?: string };
  transcription?: { offsets?: { from?: number; to?: number }; text?: string }[];
}

export class WhisperCppProvider implements SttProvider {
  readonly name: string;
  readonly maxClipSec: number;
  private readonly config: WhisperCppConfig;

  constructor(config: WhisperCppConfig) {
    if (!config.modelPath) throw new Error('whisper.cpp 需要 WHISPER_CPP_MODEL（ggml 模型檔路徑）');
    this.config = config;
    this.name = `whisper-cpp:${config.modelPath.split('/').pop()}`;
    // 本機沒有上傳大小限制，但太長的段落容易讓 Whisper 重複同一句（實測 3 分鐘課堂錄音就出現），切成 2 分鐘。
    this.maxClipSec = config.maxClipSec ?? 120;
  }

  async transcribe(clip: AudioClip, options: TranscribeOptions = {}): Promise<ClipTranscript> {
    const dir = await mkdtemp(join(tmpdir(), 'meeting-stt-'));
    try {
      const input = join(dir, 'clip.wav');
      const outPrefix = join(dir, 'out');
      await writeFile(input, clip.wav);
      const args = ['-m', this.config.modelPath, '-f', input, '-oj', '-of', outPrefix, '-np'];
      args.push('-l', options.language ?? 'auto');
      if (options.prompt) args.push('--prompt', options.prompt);
      if (this.config.threads) args.push('-t', String(this.config.threads));
      await run(this.config.binary ?? 'whisper-cli', args, { signal: options.signal, maxBuffer: 16 * 1024 * 1024 });
      const json = JSON.parse(await readFile(`${outPrefix}.json`, 'utf8')) as WhisperCppJson;
      return parseWhisperCppJson(json);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

export function parseWhisperCppJson(json: WhisperCppJson): ClipTranscript {
  const segments = (json.transcription ?? [])
    .map((t) => ({
      startSec: (t.offsets?.from ?? 0) / 1000,
      endSec: (t.offsets?.to ?? t.offsets?.from ?? 0) / 1000,
      text: (t.text ?? '').trim(),
    }))
    .filter((s) => s.text !== '');
  return { text: segments.map((s) => s.text).join(' '), segments, language: json.result?.language };
}
