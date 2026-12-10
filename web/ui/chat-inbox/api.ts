// 聊天收件匣頁面用的 API 呼叫。對應 web/src/chat-inbox/routes.ts。

export type ChatKind = 'decision' | 'task' | 'question' | 'progress' | 'meeting';
export type ChatStatus = 'proposed' | 'posted' | 'dismissed';
export type ItemAction = 'post' | 'unpost' | 'dismiss' | 'restore';

export interface ChatItem {
  id: string;
  kind: ChatKind | null;
  title: string;
  detail: string;
  owners: string[];
  dueDate: string | null;
  dueText: string | null;
  meetingAt: string | null;
  confidence: number | null;
  origin: 'ai' | 'pin';
  status: ChatStatus;
  autoPosted: boolean;
  noteId: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  source: { kind: 'discord' | 'line_upload' | 'line_webhook'; label: string };
  messageCount: number | null;
  firstSentAt: string | null;
}

export interface ChatSource {
  id: string;
  kind: ChatItem['source']['kind'];
  label: string;
  enabled: boolean;
  pending: number;
  running: number;
  failed: number;
  lastMessageAt: string | null;
}

export interface SourceMessage {
  at: string;
  speaker: string;
  body: string;
  kind: 'text' | 'media' | 'system';
  linked: boolean;
  url: string | null;
}

export interface DiscordChannel { channelId: string; enabled: boolean; label: string | null; url: string }

export interface UploadResult {
  label: string;
  firstDay: string | null;
  lastDay: string | null;
  sourceId: string;
  total: number;
  inserted: number;
  repeated: boolean;
  stats?: { total: number; text: number; media: number; system: number };
}

export const KIND_LABEL: Record<ChatKind, string> = {
  decision: '決定', task: '任務', question: '問題', progress: '進度', meeting: '會議',
};
export const KINDS = Object.keys(KIND_LABEL) as ChatKind[];
export const PAGE_SIZE = 50;

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError(0, '連不上伺服器，請檢查網路後再試一次。');
  }
  const body = await res.json().catch(() => null) as (T & { error?: string }) | null;
  if (!res.ok) throw new ApiError(res.status, body?.error ?? '服務暫時無法使用，請稍後再試。');
  return body as T;
}

export function createChatApi(teamId: string) {
  const base = `/api/teams/${encodeURIComponent(teamId)}/chat-inbox`;
  const json = (value: unknown): RequestInit => ({
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  });
  return {
    /** after = 上一頁最後一項的 id。 */
    list(status: ChatStatus, after?: string) {
      const q = new URLSearchParams({ status });
      if (after) q.set('after', after);
      return call<{ items: ChatItem[]; sources: ChatSource[] }>(`${base}?${q}`);
    },
    source: (item: string) => call<{ messages: SourceMessage[] }>(`${base}/items/${item}/source`),
    act: (item: string, action: ItemAction) => call<{ item: ChatItem }>(`${base}/items/${item}/${action}`, { method: 'POST' }),
    edit: (item: string, value: { kind: ChatKind; title: string; detail: string }) =>
      call<{ item: ChatItem }>(`${base}/items/${item}/edit`, json(value)),
    uploadLine: (text: string, label?: string) => call<UploadResult>(`${base}/line-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8', ...(label ? { 'X-Chat-Label': encodeURIComponent(label) } : {}) },
      body: text,
    }),
    discord: () => call<{ canManage: boolean; channels: DiscordChannel[] }>(`${base}/discord`),
    setDiscord: (channelId: string, enabled: boolean) => call<{ ok: true }>(`${base}/discord`, json({ channelId, enabled })),
    retry: (source: string) => call<{ requeued: number }>(`${base}/sources/${source}/retry`, { method: 'POST' }),
  };
}
export type ChatApi = ReturnType<typeof createChatApi>;

const pad = (n: number) => String(n).padStart(2, '0');
// 2026-12-03 → 12/3；2026-12-03T14:00 → 12/3 14:00（伺服器送的是台北牆上時間）
export function shortDay(value: string | null): string {
  if (!value) return '';
  const [, m, d] = /^\d{4}-(\d{2})-(\d{2})/.exec(value) ?? [];
  return m ? `${Number(m)}/${Number(d)}` : '';
}
export function shortWall(value: string | null): string {
  if (!value) return '';
  const time = /T(\d{2}:\d{2})/.exec(value)?.[1];
  return `${shortDay(value)}${time ? ' ' + time : ''}`;
}
// ISO 時間 → 台北時間 12/3 14:05
export function taipei(value: string | null): string {
  if (!value) return '';
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) return '';
  const local = new Date(t.getTime() + 8 * 3600_000);
  return `${local.getUTCMonth() + 1}/${local.getUTCDate()} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}
export function sourceName(source: ChatItem['source']): string {
  return `${source.kind === 'discord' ? 'Discord' : 'LINE'}「${source.label}」`;
}
