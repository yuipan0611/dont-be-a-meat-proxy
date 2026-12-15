// OpenAI 相容的 /audio/transcriptions 端點。
// 用途：OpenAI、Groq 等雲端，或自架的伺服器（例如用 speaches / faster-whisper-server
// 跑 Breeze-ASR-25 這類 Whisper 微調模型），只要換 baseUrl 與 model。

import type { AudioClip, ClipTranscript, SttProvider, TranscribeOptions } from '../types.ts';

export interface OpenAiCompatibleConfig {
  /** 例如 https://api.openai.com/v1、http://localhost:8000/v1 */
  baseUrl: string;
  model: string;
  apiKey?: string;
  maxClipSec?: number;
  fetch?: typeof fetch;
}

interface VerboseJson {
  text?: string;
  language?: string;
  segments?: { start?: number; end?: number; text?: string }[];
}

export class OpenAiCompatibleProvider implements SttProvider {
  readonly name: string;
  readonly maxClipSec: number;
  private readonly config: OpenAiCompatibleConfig;

  constructor(config: OpenAiCompatibleConfig) {
    if (!config.baseUrl || !config.model) throw new Error('OpenAI 相容 STT 需要 STT_BASE_URL 與 STT_MODEL');
    this.config = config;
    this.name = `openai-compatible:${config.model}`;
    // OpenAI 端點上限 25 MB；切成 5 分鐘一段（約 9.6 MB）比較保險。
    this.maxClipSec = config.maxClipSec ?? 300;
  }

  async transcribe(clip: AudioClip, options: TranscribeOptions = {}): Promise<ClipTranscript> {
    const doFetch = this.config.fetch ?? fetch;
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(clip.wav)], { type: 'audio/wav' }), 'clip.wav');
    form.append('model', this.config.model);
    form.append('response_format', 'verbose_json');
    if (options.language) form.append('language', options.language);
    if (options.prompt) form.append('prompt', options.prompt);

    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers.authorization = `Bearer ${this.config.apiKey}`;
    const response = await doFetch(`${this.config.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
      signal: options.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`STT 端點回應 HTTP ${response.status}：${detail.slice(0, 300)}`);
    }
    const payload = (await response.json()) as VerboseJson;
    const text = (payload.text ?? '').trim();
    const segments = (payload.segments ?? [])
      .map((s) => ({ startSec: Number(s.start ?? 0), endSec: Number(s.end ?? s.start ?? 0), text: (s.text ?? '').trim() }))
      .filter((s) => s.text !== '');
    if (segments.length === 0 && text !== '') segments.push({ startSec: 0, endSec: clip.durationSec, text });
    return { text, segments, language: payload.language };
  }
}
