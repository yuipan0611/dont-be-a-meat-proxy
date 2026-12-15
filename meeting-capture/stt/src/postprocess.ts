// 轉文字之後的整理：簡體轉繁體、去掉 Whisper 的重複幻覺。

import { Converter } from 'opencc-js';
import type { Segment } from './types.ts';

/** 中文輸出要用哪種字：traditional（台灣用字，預設）、simplified（不轉）、off（不轉）。 */
export type ChineseScript = 'traditional' | 'simplified' | 'off';

let toTw: ((text: string) => string) | undefined;

/** 簡體轉台灣繁體（含常用詞，例如「软件」→「軟體」）。非中文字元不受影響。 */
export function toTraditional(text: string): string {
  const convert = (toTw ??= Converter({ from: 'cn', to: 'twp' }));
  return convert(text);
}

/** 同一句話在一段裡連續重複 3 次以上（Whisper 常見的幻覺），只留一次。 */
export function collapseRepeats(text: string): string {
  return text.replace(/(.{4,}?)(?:\s*\1){2,}/gu, '$1');
}

const CJK = '\\u3400-\\u9fff\\uf900-\\ufaff';
const HALF_TO_FULL: Record<string, string> = { ',': '，', '?': '？', '!': '！', ':': '：', ';': '；' };

/** 中文字後面的半形標點改成全形（英文句子不動）。 */
export function fullWidthPunctuation(text: string): string {
  return text.replace(new RegExp(`([${CJK}])\\s*([,?!:;])\\s*`, 'gu'), (_m, ch: string, p: string) => `${ch}${HALF_TO_FULL[p]}`);
}

export function cleanSegments(segments: Segment[], script: ChineseScript = 'traditional'): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    let text = collapseRepeats(s.text).trim();
    if (script === 'traditional') text = fullWidthPunctuation(toTraditional(text));
    // 相鄰分段一字不差，也是重複幻覺。
    if (text === '' || out[out.length - 1]?.text === text) continue;
    out.push({ ...s, text });
  }
  return out;
}
