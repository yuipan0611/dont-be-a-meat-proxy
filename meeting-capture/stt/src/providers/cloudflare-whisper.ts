// 預設 STT：Cloudflare Workers AI 的 whisper-large-v3-turbo（多語言，客戶不一定講中文）。
// REST：POST https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}
// 音訊以 base64 字串放在 JSON 的 audio 欄位；官方切段教學每段約 1 MB，
// 16 kHz 單聲道 16-bit 的 30 秒約 0.96 MB，所以 maxClipSec 預設 30。

import type { AudioClip, ClipTranscript, Segment, SttProvider, TranscribeOptions } from '../types.ts';

export const CLOUDFLARE_WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';

export interface CloudflareWhisperConfig {
  accountId: string;
  apiToken: string;
  model?: string;
  maxClipSec?: number;
  /** 預設開啟：先用 VAD 濾掉沒人說話的部分，減少 Whisper 在靜音時亂編字。 */
  vadFilter?: boolean;
  fetch?: typeof fetch;
  baseUrl?: string;
}

interface CloudflareSegment {
  start?: number;
  end?: number;
  text?: string;
}

interface CloudflareResult {
  text?: string;
  segments?: CloudflareSegment[];
  transcription_info?: { language?: string };
}

interface CloudflareResponse {
  success?: boolean;
  result?: CloudflareResult;
  errors?: { code?: number; message?: string }[];
}

export class CloudflareWhisperProvider implements SttProvider {
  readonly name: string;
  readonly maxClipSec: number;
  private readonly config: CloudflareWhisperConfig;
  private readonly model: string;

  constructor(config: CloudflareWhisperConfig) {
    if (!config.accountId || !config.apiToken) {
      throw new Error('Cloudflare STT 需要 CLOUDFLARE_ACCOUNT_ID 與 CLOUDFLARE_API_TOKEN（Workers AI 權限）');
    }
    this.config = config;
    this.model = config.model ?? CLOUDFLARE_WHISPER_MODEL;
    this.name = `cloudflare:${this.model}`;
    this.maxClipSec = config.maxClipSec ?? 30;
  }

  async transcribe(clip: AudioClip, options: TranscribeOptions = {}): Promise<ClipTranscript> {
    const doFetch = this.config.fetch ?? fetch;
    const base = this.config.baseUrl ?? 'https://api.cloudflare.com/client/v4';
    const url = `${base}/accounts/${encodeURIComponent(this.config.accountId)}/ai/run/${this.model}`;
    const body: Record<string, unknown> = {
      audio: Buffer.from(clip.wav).toString('base64'),
      vad_filter: this.config.vadFilter ?? true,
    };
    if (options.language) body.language = options.language;
    if (options.prompt) body.initial_prompt = options.prompt;

    const response = await doFetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.config.apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: options.signal,
    });
    const payload = (await response.json().catch(() => ({}))) as CloudflareResponse;
    if (!response.ok || payload.success === false || !payload.result) {
      const detail = payload.errors?.map((e) => e.message).filter(Boolean).join('; ') || `HTTP ${response.status}`;
      throw new Error(`Cloudflare Workers AI 轉錄失敗：${detail}`);
    }
    return toClipTranscript(payload.result, clip.durationSec);
  }
}

export function toClipTranscript(result: CloudflareResult, clipDurationSec: number): ClipTranscript {
  const text = (result.text ?? '').trim();
  const segments: Segment[] = (result.segments ?? [])
    .map((s) => ({
      startSec: Number(s.start ?? 0),
      endSec: Number(s.end ?? s.start ?? 0),
      text: (s.text ?? '').trim(),
    }))
    .filter((s) => s.text !== '');
  // 沒有分段時間時，整段當成一行。
  if (segments.length === 0 && text !== '') segments.push({ startSec: 0, endSec: clipDurationSec, text });
  return { text, segments, language: result.transcription_info?.language };
}
