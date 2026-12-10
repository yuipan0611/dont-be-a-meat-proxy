// 聊天收件匣的項目 ↔ 白板便利貼。Web（組員按「貼上白板」「撤銷」「改內容」）和 yui貓 bot（自動貼上）共用。
//
// 便利貼都以 yui貓 的名義寫入（CHAT_ACTOR），但不留 ownerId：組員在白板上也能直接刪掉，
// 刪掉後收件匣的「撤銷」照樣能把項目退回收件匣。
// 位置：放在白板最左邊一欄，往下排，不蓋住大家已經放的東西。（暫定）

import { applyOp } from '../../web/git-board/api/operations.mjs';

export const CHAT_ACTOR = { id: 'yui-cat', name: 'yui貓' } as const;
export const CHAT_TAG = '聊天收件匣';
export const KIND_LABEL: Record<ChatKind, string> = {
  decision: '決定', task: '任務', question: '問題', progress: '進度', meeting: '會議',
};
const SOURCE_LABEL: Record<string, string> = { discord: 'Discord', line_upload: 'LINE', line_webhook: 'LINE' };
const NOTE = { w: 240, h: 150, gap: 24, lane: 320 };

export type ChatKind = 'decision' | 'task' | 'question' | 'progress' | 'meeting';
export interface ChatNoteItem {
  id: string;
  kind: ChatKind | null;
  title: string;
  detail: string;
  owners: string[];
  due_date: string | Date | null;
  due_text: string | null;
  meeting_at: string | Date | null;
  source_kind: string;
  source_label: string;
  first_sent_at: string | Date | null;
}
interface BoardItem { id: string; type: string; x: number; y: number; w: number; h: number; tags?: string[]; version?: number; ownerId?: string }
export interface BoardState { revision: number; items: BoardItem[]; [key: string]: unknown }

export const noteIdFor = (itemId: string) => 'chat-' + itemId;

const taipei = (value: string | Date) => new Date(new Date(value).getTime() + 8 * 3600_000).toISOString();
const pad = (n: number) => String(n).padStart(2, '0');
// node-pg 把 date / timestamp（不帶時區）解析成本機時間的 Date，所以用本機的年月日時分還原。
const wall = (value: string | Date) => typeof value === 'string' ? value
  : `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** 便利貼上的文字：一眼看得懂是什麼、誰負責、何時要好，以及從哪裡來。 */
export function noteText(item: ChatNoteItem): string {
  const lines = [`【${item.kind ? KIND_LABEL[item.kind] : '待分類'}】${item.title}`];
  if (item.owners.length) lines.push('負責：' + item.owners.join('、'));
  if (item.due_date) {
    const iso = wall(item.due_date);
    lines.push('期限：' + md(iso) + (item.due_text && item.due_text !== md(iso) ? `（${item.due_text}）` : ''));
  } else if (item.due_text) lines.push('期限：' + item.due_text);
  if (item.meeting_at) {
    const iso = wall(item.meeting_at);
    lines.push(`時間：${md(iso)} ${iso.slice(11, 16)}`);
  }
  if (item.detail) lines.push('', item.detail);
  const when = item.first_sent_at ? ' · ' + md(taipei(item.first_sent_at)) : '';
  lines.push('', `來自 ${SOURCE_LABEL[item.source_kind] ?? item.source_kind}「${item.source_label}」${when}`);
  return lines.join('\n');
}

export function noteTags(item: ChatNoteItem): string[] {
  const tags = [CHAT_TAG, 'kind:' + (item.kind ?? 'unknown'), 'source:' + (SOURCE_LABEL[item.source_kind] ?? item.source_kind)];
  for (const owner of item.owners.slice(0, 8)) tags.push('owner:' + owner.slice(0, 100));
  return tags;
}

/** 新便利貼的位置：所有卡片左邊一欄；已有聊天便利貼就接在最下面那張下面。 */
export function nextNotePosition(state: BoardState): { x: number; y: number } {
  const cards = state.items.filter(i => i.type !== 'arrow' && i.type !== 'stroke');
  const chat = cards.filter(i => i.tags?.includes(CHAT_TAG));
  if (chat.length) {
    const x = Math.min(...chat.map(i => i.x));
    const bottom = Math.max(...chat.filter(i => i.x === x).map(i => i.y + i.h), ...chat.map(i => i.y));
    return { x, y: bottom + NOTE.gap };
  }
  if (!cards.length) return { x: 0, y: 0 };
  return { x: Math.min(...cards.map(i => i.x)) - NOTE.lane, y: Math.min(...cards.map(i => i.y)) };
}

function apply(state: BoardState, op: Record<string, unknown>): number {
  return applyOp(state, { ...op, baseRevision: state.revision }, CHAT_ACTOR);
}

/** 貼上（或已在白板上就更新內容）。回傳便利貼 id；版本衝突時丟出 status 409。 */
export function upsertNote(state: BoardState, item: ChatNoteItem, opId: string): string {
  const id = noteIdFor(item.id);
  const current = state.items.find(i => i.id === id);
  const at = current ?? { ...nextNotePosition(state), w: NOTE.w, h: NOTE.h };
  const status = apply(state, {
    opId, kind: 'upsert', expectedVersion: current?.version ?? 0,
    item: { id, type: 'note', text: noteText(item), tags: noteTags(item), x: at.x, y: at.y, w: at.w, h: at.h },
  });
  if (status !== 200) throw Object.assign(new Error('Board changed, try again'), { status: 409 });
  const note = state.items.find(i => i.id === id);
  if (note) delete note.ownerId;
  return id;
}

/** 從白板拿掉。便利貼已經被組員刪掉也算成功。 */
export function removeNote(state: BoardState, noteId: string, opId: string): void {
  const current = state.items.find(i => i.id === noteId);
  if (!current) return;
  const status = apply(state, { opId, kind: 'delete', id: noteId, expectedVersion: current.version ?? 0 });
  if (status !== 200) throw Object.assign(new Error('Board changed, try again'), { status: 409 });
}
