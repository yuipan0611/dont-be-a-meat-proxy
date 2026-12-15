// 把一場會議的多條音軌（通常是「我」＝麥克風、「其他人」＝系統音訊）轉成一份依時間排序的逐字稿。
// 分軌錄音讓我們不用做說話者辨識，就能分出自己和別人。

import { cleanSegments, type ChineseScript } from './postprocess.ts';
import { DailyLimitError, DailyLimitedProvider } from './daily-limit.ts';
import type { SttProvider, TranscribeOptions, TranscriptLine } from './types.ts';
import { parseWav, rmsLevel, splitWav } from './wav.ts';

export interface Track {
  speaker: string;
  wav: Uint8Array;
}

export interface MeetingOptions extends TranscribeOptions {
  /** 低於這個音量（RMS，0–1）的切片視為靜音，不送去 STT。預設 0.003（約 -50 dBFS）。 */
  silenceRms?: number;
  /** 中文輸出用字，預設 traditional（簡體會轉成台灣繁體）。 */
  chineseScript?: ChineseScript;
  /** 每完成一段就回報，方便 CLI 顯示進度。 */
  onProgress?: (done: number, total: number) => void;
}

export async function transcribeMeeting(
  provider: SttProvider,
  tracks: Track[],
  options: MeetingOptions = {},
): Promise<TranscriptLine[]> {
  const silence = options.silenceRms ?? 0.003;
  const jobs = tracks.flatMap((track) => {
    const audio = parseWav(track.wav);
    if (audio.sampleRate !== 16000 || audio.channels !== 1) {
      // 不在這裡重新取樣：錄音端負責輸出 16 kHz 單聲道。其他格式照送，交給模型處理。
      console.warn(`[stt] ${track.speaker} 音軌是 ${audio.sampleRate} Hz / ${audio.channels} 聲道，建議 16 kHz 單聲道`);
    }
    return splitWav(audio, provider.maxClipSec)
      .filter((clip) => rmsLevel(parseWav(clip.wav).samples) >= silence)
      .map((clip) => ({ speaker: track.speaker, clip }));
  });

  // 雲端有每日上限時，先算整場要用多少，不夠就一段都不送，避免只轉一半。
  if (provider instanceof DailyLimitedProvider) {
    const needed = jobs.reduce((sum, job) => sum + job.clip.durationSec, 0);
    const remaining = await provider.remainingSec();
    if (needed > remaining) {
      const used = await provider.usedTodaySec();
      throw new DailyLimitError(used, used + remaining);
    }
  }

  const lines: TranscriptLine[] = [];
  let done = 0;
  // 依序送出：免費額度有速率限制，期末專案也不需要並行加速。
  for (const job of jobs) {
    const result = await provider.transcribe(job.clip, options);
    for (const s of cleanSegments(result.segments, options.chineseScript)) {
      lines.push({
        speaker: job.speaker,
        startSec: job.clip.offsetSec + s.startSec,
        endSec: job.clip.offsetSec + s.endSec,
        text: s.text,
      });
    }
    done += 1;
    options.onProgress?.(done, jobs.length);
  }
  return mergeLines(lines);
}

/**
 * 依開始時間排序；同一個人連續、間隔很短的句子併成一行，讀起來比較順。
 * 一行最長 maxLineSec 秒，避免一個人講很久時整段擠成一行、只剩一個時間戳。
 */
export function mergeLines(lines: TranscriptLine[], joinGapSec = 1.5, maxLineSec = 30): TranscriptLine[] {
  const sorted = [...lines].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  const out: TranscriptLine[] = [];
  for (const line of sorted) {
    const last = out[out.length - 1];
    if (
      last &&
      last.speaker === line.speaker &&
      line.startSec - last.endSec <= joinGapSec &&
      line.endSec - last.startSec <= maxLineSec
    ) {
      last.endSec = Math.max(last.endSec, line.endSec);
      last.text = joinText(last.text, line.text);
    } else {
      out.push({ ...line });
    }
  }
  return out;
}

function joinText(a: string, b: string): string {
  // 中日文不需要空白；英文等用空白分隔。
  const cjk = /[぀-ヿ㐀-鿿＀-￯]$/u;
  return cjk.test(a) || /^[぀-ヿ㐀-鿿＀-￯]/u.test(b) ? `${a}${b}` : `${a} ${b}`;
}

export function formatTimestamp(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function toMarkdown(lines: TranscriptLine[], title = '會議逐字稿'): string {
  const body = lines.map((l) => `- **${formatTimestamp(l.startSec)} ${l.speaker}**：${l.text}`).join('\n');
  return `# ${title}\n\n${body}\n`;
}
