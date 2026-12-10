// LINE「傳送聊天記錄」匯出的 .txt → 一則一則的訊息，給聊天收件匣用。
//
// 支援的格式（台灣中文版手機 App，2026-12 實際匯出確認過）：
//   [LINE] <群組名稱>的聊天記錄
//   儲存日期： 2026/12/10 20:30
//   （空行）
//   2026/11/05（四）
//   16:07<TAB><發言者><TAB><內容>
//   16:08<TAB><TAB><系統訊息，例如某某已新增某某至群組、已收回訊息>
//   多行內容用雙引號包起來，內文的 " 寫成 ""；記事本等內容也可能直接換行接在後面。
// 也接受英文版標頭「[LINE] Chat history in/with …」、「上午／下午 h:mm」與 12 小時制的 AM/PM。
// 時間一律當台北時間（LINE 匯出不帶時區）。
//
// 內文與發言者都在這裡遮蔽秘密（密碼、金鑰、身分證、卡號）；email 與電話照 Yui 2026-12-10 的決定保留。

import { createHash } from 'node:crypto';
import { maskSensitive } from '../../../ops/memory-bridge/discord-history.ts';

export const MAX_EXPORT_BYTES = 2 * 1024 * 1024;
export const MAX_MESSAGES = 20_000;

export type LineMessageKind = 'text' | 'media' | 'system';
export interface LineMessage {
  /** 穩定的去重鍵：'line:' + sha256(日期、時間、內文、同一分鐘同內文的第幾則)。不含發言者，因為每個人匯出的暱稱可能不同。 */
  key: string;
  /** ISO 時間，+08:00 */
  sent_at: string;
  speaker: string;
  body: string;
  kind: LineMessageKind;
  masked: string[];
}
export interface LineExport {
  title: string | null;
  messages: LineMessage[];
  firstDay: string | null;
  lastDay: string | null;
  stats: { text: number; media: number; system: number };
}

export class LineExportError extends Error {
  readonly code: 'not_line' | 'too_large' | 'too_many' | 'empty';
  constructor(code: LineExportError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

const HEADER = /^\[LINE\]\s*(.+?)\s*$/;
const TITLE_ZH = /^(.+?)的聊天記錄$/;
const TITLE_EN = /^Chat history (?:in|with) (.+)$/i;
const DATE = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?:\s*[（(][^）)]*[）)]|\s*(?:星期|週)[一二三四五六日天]|,?\s*[A-Za-z]{3,9})?\s*$/;
const MESSAGE = /^(上午|下午|AM\s?|PM\s?)?(\d{1,2}):(\d{2})(\s?[AaPp][Mm])?\t([^\t]*)\t?(.*)$/;
// 整則只有一個佔位字樣的，是照片、貼圖等；內容看不到，只留「誰在何時傳了什麼」。
const MEDIA = /^\[(?:照片|貼圖|影片|檔案|語音訊息|相簿|位置資訊|聯絡資訊|禮物|Photo|Sticker|Video|File|Voice message|Album|Location|Contact)\]$/i;
const BIDI = /[⁦-⁩‎‏‪-‮]/g;

const pad = (n: number | string) => String(n).padStart(2, '0');

function to24h(prefix: string | undefined, hour: number, suffix: string | undefined): number {
  const marker = (prefix ?? suffix ?? '').trim().toUpperCase();
  if (marker === '下午' || marker === 'PM') return hour % 12 + 12;
  if (marker === '上午' || marker === 'AM') return hour % 12;
  return hour;
}

/** 去掉外層雙引號，把 "" 還原成 "。沒有成對的就照原樣。 */
function unquote(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1).replace(/""/g, '"');
  return raw;
}

/** 引號內容到這一行是否結束：結尾有奇數個 "（成對的 "" 是內文裡的引號）。開頭那行先去掉開頭的引號。 */
function closesQuote(text: string, opening: boolean): boolean {
  const rest = opening ? text.slice(1) : text;
  const run = /"+$/.exec(rest)?.[0].length ?? 0;
  return run % 2 === 1;
}

export function parseLineExport(input: string): LineExport {
  if (Buffer.byteLength(input, 'utf8') > MAX_EXPORT_BYTES) {
    throw new LineExportError('too_large', '檔案超過 2 MB，請分段匯出後再上傳。');
  }
  const lines = input.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const header = HEADER.exec(lines[0] ?? '');
  if (!header) throw new LineExportError('not_line', '這不像 LINE 匯出的聊天記錄：第一行應該是「[LINE] …的聊天記錄」。');
  const name = header[1];
  const title = (TITLE_ZH.exec(name)?.[1] ?? TITLE_EN.exec(name)?.[1] ?? name).trim() || null;

  interface Raw { day: string; time: string; speaker: string; text: string; quoted: boolean; closed: boolean }
  const raws: Raw[] = [];
  let day: string | null = null;
  let current: Raw | null = null;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    // 引號裡的多行內容：一直讀到結尾引號，中間就算長得像日期或時間也算內文。
    if (current?.quoted && !current.closed) {
      current.text += '\n' + line;
      if (closesQuote(line, false)) current.closed = true;
      continue;
    }
    const date = DATE.exec(line);
    if (date && !line.includes('\t')) {
      day = `${date[1]}-${pad(date[2])}-${pad(date[3])}`;
      current = null;
      continue;
    }
    const msg = day ? MESSAGE.exec(line) : null;
    if (msg && day) {
      const hour = to24h(msg[1], Number(msg[2]), msg[4]);
      if (hour > 23 || Number(msg[3]) > 59) { if (current) current.text += '\n' + line; continue; }
      const text = msg[6];
      const quoted = text.startsWith('"');
      current = {
        day, time: `${pad(hour)}:${msg[3]}`, speaker: msg[5], text, quoted,
        closed: !quoted || closesQuote(text, true),
      };
      raws.push(current);
      continue;
    }
    // 沒有引號的換行內容（例如記事本）接在上一則後面；標頭、儲存日期等前置行略過。
    if (current) current.text += '\n' + line;
  }

  // 引號沒關上的（格式怪），退回只用第一行。
  for (const r of raws) {
    if (r.quoted && !r.closed) {
      const [first] = r.text.split('\n');
      r.text = first;
      r.quoted = false;
    }
  }

  const seen = new Map<string, number>();
  const stats = { text: 0, media: 0, system: 0 };
  const messages: LineMessage[] = [];
  for (const r of raws) {
    const body = unquote(r.text.replace(/\s+$/, '')).replace(BIDI, '').trim();
    const speaker = r.speaker.replace(BIDI, '').trim();
    const finalKind: LineMessageKind = !speaker || (body.length <= 80 && /(已收回訊息|unsent a message)$/.test(body))
      ? 'system' : MEDIA.test(body) ? 'media' : 'text';
    if (!body && finalKind !== 'system') continue;
    const masked = maskSensitive(body);
    const who = maskSensitive(speaker);
    const normalized = masked.text.replace(/\s+/g, ' ');
    const base = JSON.stringify([r.day, r.time, normalized]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const key = 'line:' + createHash('sha256').update(JSON.stringify([r.day, r.time, normalized, n])).digest('hex');
    stats[finalKind]++;
    messages.push({
      key,
      sent_at: `${r.day}T${r.time}:00+08:00`,
      speaker: Array.from(who.text).slice(0, 120).join(''),
      body: Array.from(masked.text).slice(0, 8000).join(''),
      kind: finalKind,
      masked: [...new Set([...masked.masked, ...who.masked])].sort(),
    });
    if (messages.length > MAX_MESSAGES) {
      throw new LineExportError('too_many', `訊息超過 ${MAX_MESSAGES} 則，請分段匯出後再上傳。`);
    }
  }
  if (!messages.length) throw new LineExportError('empty', '檔案裡沒有讀到任何訊息。');
  return { title, messages, firstDay: messages[0].sent_at.slice(0, 10), lastDay: messages.at(-1)!.sent_at.slice(0, 10), stats };
}
