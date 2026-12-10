// 聊天收件匣的 AI 分類：把一段聊天整理成「決定、任務、問題、進度、會議」項目。
// 走 LLM 閘道（Anthropic Messages 格式，output_config json_schema；閘道不支援 strict，所以這裡自己驗證）。

import { createHash } from 'node:crypto';

export type ChatKind = 'decision' | 'task' | 'question' | 'progress' | 'meeting';
export const KINDS: readonly ChatKind[] = ['decision', 'task', 'question', 'progress', 'meeting'];

export interface BatchMessage { id: number; externalKey: string; sentAt: Date; speaker: string; body: string }
export interface ClassifiedItem {
  kind: ChatKind; title: string; detail: string; owners: string[];
  dueDate: string | null; dueText: string | null; meetingAt: string | null;
  confidence: number; messageIds: number[]; itemKey: string;
}

export const SYSTEM_PROMPT = `你是小組專案的聊天整理員。輸入是一段群組聊天（已遮蔽密碼等敏感資料）。只找出和專案有關、之後需要有人記得或去做的事，分成五類：
decision（大家已同意或負責人宣布的決定，例如技術選型、題目、規則）
task（要某人去做的事，常有負責人和期限）
question（還沒有答案、需要有人回覆的專案問題）
progress（某件事完成了或進度回報）
meeting（約好的會議或討論時間地點）
規則：
1. 閒聊、玩笑、梗、貼圖、吃飯、座位等與專案成果無關的事，以及單純附和（好、收到、+1）都不要。
2. 一則訊息交代多件事或多個人時（例如「@A 12/3 前交初稿，@B 做簡報」），拆成多個項目，每個都引用同一個訊息 id。
3. owners 只寫訊息中出現的名字（@ 後面的名字或明確點名的人），不要猜；沒有就空陣列。「@All」不是人名。
4. 期限：due_text 照抄原文（例如「12/3」「週五 19:00 前」），due_date 依該訊息的日期換算成 YYYY-MM-DD（台北時間）；不確定就 null。meeting_at 是會議開始時間 YYYY-MM-DDTHH:MM，不確定就 null。
5. context 只是前文，幫你理解，不要從 context 產生項目。
6. title 用一句話（40 字內）寫成能直接貼在便利貼上的句子；detail 補充必要細節（200 字內），不要加入原文沒有的資訊。
7. 後面的訊息推翻或更正了前面的（例如改時間），以最後的狀態為準，只留一個項目。
8. confidence 是你對「這是值得放上專案白板的事」的把握，0 到 1；不確定就給低分，不要硬湊。
只回傳符合 schema 的 JSON：{"items":[...]}，沒有項目就回 {"items":[]}。`;

export const ITEMS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: {
    items: {
      type: 'array', maxItems: 60, items: {
        type: 'object', additionalProperties: false,
        required: ['kind', 'title', 'detail', 'owners', 'due_text', 'due_date', 'meeting_at', 'message_ids', 'confidence'],
        properties: {
          kind: { enum: KINDS },
          title: { type: 'string', maxLength: 60 },
          detail: { type: 'string', maxLength: 300 },
          owners: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 40 } },
          due_text: { type: ['string', 'null'], maxLength: 40 },
          due_date: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          meeting_at: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' },
          message_ids: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', pattern: '^m\\d+$' } },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
    },
  },
} as const;

const TZ = 8 * 3600_000;
const taipei = (d: Date) => new Date(d.getTime() + TZ).toISOString();
const at = (d: Date) => taipei(d).slice(0, 16).replace('T', ' ');
// 分類不需要 email 和電話，送給 AI 之前拿掉（資料庫裡照 Yui 的決定保留）。
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?<!\d)(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)|(?<!\d)0\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g;
// 預設和資料庫上限（8000 字）一樣：整則送出，長訊息後段的決定或任務才不會被漏掉。
export const forModel = (text: string, max = 8000) =>
  Array.from(text.replace(EMAIL, '[email]').replace(PHONE, '[電話]')).slice(0, max).join('');

export function buildRequest({ model, messages, context, members, sourceLabel, sourceKind, now = new Date() }: {
  model: string; messages: BatchMessage[]; context: BatchMessage[]; members: string[];
  sourceLabel: string; sourceKind: string; now?: Date;
}) {
  const payload = {
    today: taipei(now).slice(0, 10), timezone: 'Asia/Taipei',
    source: { kind: sourceKind.startsWith('line') ? 'LINE' : 'Discord', label: sourceLabel },
    team_members: members.slice(0, 40),
    context: context.map((m, i) => ({ id: 'c' + (i + 1), at: at(m.sentAt), speaker: m.speaker, text: forModel(m.body, 400) })),
    messages: messages.map((m, i) => ({ id: 'm' + (i + 1), at: at(m.sentAt), speaker: m.speaker, text: forModel(m.body) })),
  };
  return {
    model, max_tokens: 4000, system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: JSON.stringify(payload) }],
    output_config: { format: { type: 'json_schema', schema: ITEMS_SCHEMA } },
  };
}

const clamp = (v: unknown, max: number) => typeof v === 'string' ? Array.from(v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim()).slice(0, max).join('') : '';
const pad = (n: number) => String(n).padStart(2, '0');

/** 「12/3」「12月3日」換成日期：以訊息日期為準，比訊息早超過 6 個月就算隔年。 */
export function resolveMonthDay(text: string | null, sentAt: Date): string | null {
  // 寫了年份（2027/12/3、2027年12月3日、2027-12-03）就照寫的。
  const y = text && /(?<!\d)(\d{4})\s*[/／\-年.]\s*(\d{1,2})\s*[/／\-月.]\s*(\d{1,2})(?!\d)/.exec(text);
  if (y) return calendarDate(Number(y[1]), Number(y[2]), Number(y[3]));
  const m = text && /(?<!\d)(\d{1,2})\s*[/／月]\s*(\d{1,2})(?!\d)/.exec(text);
  if (!m) return null;
  const month = Number(m[1]), day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const sent = taipei(sentAt);
  let year = Number(sent.slice(0, 4));
  const sentMonth = Number(sent.slice(5, 7));
  if (month - sentMonth < -6) year++;
  if (month - sentMonth > 6) year--;
  return calendarDate(year, month, day);
}

/** 真的存在的日期才回傳 YYYY-MM-DD（2/30、13 月都不行）。 */
function calendarDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

// Date.parse 會把 2026-02-30 默默變成 3/2，所以逐欄位檢查；不合法的欄位丟掉，免得整批寫入失敗。
const validDate = (v: unknown) => {
  const m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? calendarDate(Number(m[1]), Number(m[2]), Number(m[3])) : null;
};
const validMinute = (v: unknown) => {
  const m = typeof v === 'string' && /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(v);
  return m && validDate(m[1]) && Number(m[2]) < 24 && Number(m[3]) < 60 ? v as string : null;
};
const withinDays = (iso: string, from: Date, days: number) => Math.abs(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') - Date.parse(taipei(from).slice(0, 10) + 'T00:00:00Z')) <= days * 86400_000;

export const itemKey = (sourceId: string, externalKeys: string[], kind: string, title: string) =>
  createHash('sha256').update(JSON.stringify([sourceId, [...externalKeys].sort(), kind, title.replace(/\s+/g, '')])).digest('hex');

/**
 * 驗證並整理 AI 的回答。引用了不存在（或 context）的訊息 id 的項目丟掉；長度截斷；
 * 「M/D」期限以程式依訊息日期重算（比 AI 準）；信心低於 minConfidence 的不要。
 * 回傳 null 表示回答整個不能用（算這批失敗）。
 */
export function parseItems(text: string, batch: BatchMessage[], sourceId: string, minConfidence = 0.3): ClassifiedItem[] | null {
  let data: any;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || !Array.isArray(data.items)) return null;
  const out: ClassifiedItem[] = [];
  let invalid = 0;
  for (const raw of data.items.slice(0, 60)) {
    const kind = raw?.kind;
    const ids = Array.isArray(raw?.message_ids) ? raw.message_ids : [];
    const refs = [...new Set(ids.map((id: unknown) => typeof id === 'string' && /^m\d+$/.test(id) ? Number(id.slice(1)) : NaN))] as number[];
    const title = clamp(raw?.title, 120);
    if (!KINDS.includes(kind) || !title || !refs.length || refs.some(n => !Number.isInteger(n) || n < 1 || n > batch.length)) {
      invalid++;
      continue;
    }
    const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.min(1, Math.max(0, raw.confidence)) : 0;
    if (confidence < minConfidence) continue;
    const linked = refs.slice(0, 10).map(n => batch[n - 1]);
    const first = linked.reduce((a, b) => a.sentAt <= b.sentAt ? a : b);
    const dueText = clamp(raw.due_text, 40) || null;
    let dueDate = resolveMonthDay(dueText, first.sentAt);
    if (!dueDate) {
      const given = validDate(raw.due_date);
      dueDate = given && withinDays(given, first.sentAt, 120) ? given : null;
    }
    const meeting = validMinute(raw.meeting_at);
    const owners = [...new Set((Array.isArray(raw.owners) ? raw.owners : [])
      .map((o: unknown) => clamp(o, 40).replace(/^@/, '')).filter((o: string) => o && !/^(all|everyone|here|所有人|大家)$/i.test(o)))].slice(0, 8) as string[];
    out.push({
      kind, title, detail: clamp(raw.detail, 1000), owners, dueDate, dueText,
      meetingAt: meeting && withinDays(meeting, first.sentAt, 120) ? meeting : null,
      confidence, messageIds: linked.map(m => m.id),
      itemKey: itemKey(sourceId, linked.map(m => m.externalKey), kind, title),
    });
  }
  if (data.items.length && invalid / data.items.length > 0.5) return null;
  return out;
}
