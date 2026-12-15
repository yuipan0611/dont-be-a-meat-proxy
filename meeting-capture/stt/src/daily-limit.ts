// 每日用量上限：雲端 STT 每天最多轉多少分鐘，超過就不再上傳，避免產生帳單。
//
// Cloudflare Workers AI 的免費額度是每天 10,000 neurons，UTC 00:00 重置；
// whisper-large-v3-turbo 每分鐘約 46.63 neurons，所以 200 分鐘 ≈ 9,326 neurons，留一點餘裕。
// 用量記在本機檔案（預設 ~/.config/meeting-capture/stt-usage.json），以 UTC 日期分天。

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AudioClip, ClipTranscript, SttProvider, TranscribeOptions } from './types.ts';

export const DEFAULT_DAILY_LIMIT_MIN = 200;

export class DailyLimitError extends Error {
  readonly usedSec: number;
  readonly limitSec: number;
  constructor(usedSec: number, limitSec: number) {
    super(
      `今天的轉文字額度用完了（已用 ${Math.round(usedSec / 60)} / ${Math.round(limitSec / 60)} 分鐘，UTC 00:00＝台灣早上 8 點重置）。` +
        '為了不產生費用，這次先不上傳；錄音檔有保留，明天可以再轉，或改用本機 STT_PROVIDER=whisper-cpp。',
    );
    this.name = 'DailyLimitError';
    this.usedSec = usedSec;
    this.limitSec = limitSec;
  }
}

export interface DailyLimitConfig {
  limitSec: number;
  ledgerPath?: string;
  now?: () => Date;
}

type Ledger = Record<string, number>;

export function defaultLedgerPath(): string {
  return join(homedir(), '.config', 'meeting-capture', 'stt-usage.json');
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function readLedger(path: string): Promise<Ledger> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Ledger) : {};
  } catch {
    return {};
  }
}

/** 包住一個 SttProvider：每段送出前先檢查今天的用量，送出成功後記帳。 */
export class DailyLimitedProvider implements SttProvider {
  readonly name: string;
  readonly maxClipSec: number;
  private readonly inner: SttProvider;
  private readonly limitSec: number;
  private readonly ledgerPath: string;
  private readonly now: () => Date;

  constructor(inner: SttProvider, config: DailyLimitConfig) {
    this.inner = inner;
    this.name = inner.name;
    this.maxClipSec = inner.maxClipSec;
    this.limitSec = config.limitSec;
    this.ledgerPath = config.ledgerPath ?? defaultLedgerPath();
    this.now = config.now ?? (() => new Date());
  }

  async usedTodaySec(): Promise<number> {
    return (await readLedger(this.ledgerPath))[utcDay(this.now())] ?? 0;
  }

  async remainingSec(): Promise<number> {
    return Math.max(0, this.limitSec - (await this.usedTodaySec()));
  }

  async transcribe(clip: AudioClip, options?: TranscribeOptions): Promise<ClipTranscript> {
    const used = await this.usedTodaySec();
    // 計費以整段音訊長度算，所以用整段長度判斷，不會超過上限。
    if (used + clip.durationSec > this.limitSec) throw new DailyLimitError(used, this.limitSec);
    const result = await this.inner.transcribe(clip, options);
    const ledger = await readLedger(this.ledgerPath);
    const day = utcDay(this.now());
    // 只保留最近 7 天，檔案不會一直長大。
    const kept: Ledger = Object.fromEntries(Object.entries(ledger).sort(([a], [b]) => b.localeCompare(a)).slice(0, 6));
    kept[day] = (ledger[day] ?? 0) + clip.durationSec;
    await mkdir(dirname(this.ledgerPath), { recursive: true });
    await writeFile(this.ledgerPath, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 });
    return result;
  }
}
