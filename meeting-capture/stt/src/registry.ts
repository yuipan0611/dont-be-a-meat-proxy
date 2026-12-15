// 依環境變數挑選 STT provider。新增模型時：寫一個 SttProvider，再在這裡加一個 case。
//
//   STT_PROVIDER=cloudflare（預設）  CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, [STT_MODEL]
//   STT_PROVIDER=whisper-cpp          WHISPER_CPP_MODEL, [WHISPER_CPP_BIN], [WHISPER_CPP_THREADS]
//   STT_PROVIDER=openai-compatible    STT_BASE_URL, STT_MODEL, [STT_API_KEY]
//   共用：[STT_MAX_CLIP_SEC]
//   雲端（cloudflare、openai-compatible）：[STT_DAILY_LIMIT_MIN] 每日上限，預設 200 分鐘，
//     設 unlimited 才取消；[STT_USAGE_FILE] 用量紀錄檔。本機 whisper-cpp 不設上限。

import { DEFAULT_DAILY_LIMIT_MIN, DailyLimitedProvider } from './daily-limit.ts';
import { CloudflareWhisperProvider } from './providers/cloudflare-whisper.ts';
import { OpenAiCompatibleProvider } from './providers/openai-compatible.ts';
import { WhisperCppProvider } from './providers/whisper-cpp.ts';
import type { SttProvider } from './types.ts';

export const PROVIDER_NAMES = ['cloudflare', 'whisper-cpp', 'openai-compatible'] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

type Env = Record<string, string | undefined>;

function optionalNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`數字設定不正確：${value}`);
  return n;
}

function withDailyLimit(provider: SttProvider, env: Env): SttProvider {
  const raw = env.STT_DAILY_LIMIT_MIN ?? '';
  if (raw.toLowerCase() === 'unlimited') return provider;
  const minutes = optionalNumber(raw) ?? DEFAULT_DAILY_LIMIT_MIN;
  return new DailyLimitedProvider(provider, { limitSec: minutes * 60, ledgerPath: env.STT_USAGE_FILE || undefined });
}

export function createProvider(env: Env = process.env, fetchImpl?: typeof fetch): SttProvider {
  const name = (env.STT_PROVIDER ?? 'cloudflare') as ProviderName;
  const maxClipSec = optionalNumber(env.STT_MAX_CLIP_SEC);
  switch (name) {
    case 'cloudflare':
      return withDailyLimit(
        new CloudflareWhisperProvider({
          accountId: env.CLOUDFLARE_ACCOUNT_ID ?? '',
          apiToken: env.CLOUDFLARE_API_TOKEN ?? '',
          model: env.STT_MODEL || undefined,
          maxClipSec,
          fetch: fetchImpl,
        }),
        env,
      );
    case 'whisper-cpp':
      return new WhisperCppProvider({
        modelPath: env.WHISPER_CPP_MODEL ?? '',
        binary: env.WHISPER_CPP_BIN || undefined,
        threads: optionalNumber(env.WHISPER_CPP_THREADS),
        maxClipSec,
      });
    case 'openai-compatible':
      return withDailyLimit(
        new OpenAiCompatibleProvider({
          baseUrl: env.STT_BASE_URL ?? '',
          model: env.STT_MODEL ?? '',
          apiKey: env.STT_API_KEY || undefined,
          maxClipSec,
          fetch: fetchImpl,
        }),
        env,
      );
    default:
      throw new Error(`不認得的 STT_PROVIDER：${String(name)}（可用：${PROVIDER_NAMES.join(', ')}）`);
  }
}
