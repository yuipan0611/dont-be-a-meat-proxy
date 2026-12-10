// /api/teams/:teamId/chat-inbox… — 聊天收件匣的 API。只接受組員的登入 cookie（Agent 憑證不行）。
//
//   GET  …/chat-inbox?status=proposed|posted|dismissed&after=<item> → { items, sources }
//   GET  …/chat-inbox/items/:item/source                              → { messages }
//   POST …/chat-inbox/items/:item/(post|unpost|dismiss|restore)       → { item }
//   POST …/chat-inbox/items/:item/edit   {kind,title,detail}          → { item }
//   POST …/chat-inbox/line-upload        text/plain（LINE 匯出 .txt）  → 匯入結果
//   GET  …/chat-inbox/discord                                         → { canManage, channels: [{channelId,enabled,label,url}] }
//   POST …/chat-inbox/discord            {channelId,enabled}（owner） → { ok }
//   POST …/chat-inbox/sources/:source/retry                           → { requeued }

import type { IncomingMessage, ServerResponse } from 'node:http';
import { LineExportError, MAX_EXPORT_BYTES, parseLineExport } from './line-export.ts';
import { CHAT_KINDS, ChatInboxError, type ChatInboxStore, type ChatStatus } from './store.ts';

type Send = (res: ServerResponse, status: number, value: unknown) => void;
interface TeamsLike {
  session(token: string): Promise<unknown>;
  get(token: string, team: string): Promise<{ role: string; member_id: string } | null>;
}
interface AuthLike { teamToken(req: IncomingMessage): string }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const STATUSES: readonly ChatStatus[] = ['proposed', 'posted', 'dismissed'];
const pad = (n: number) => String(n).padStart(2, '0');
const day = (v: Date | string | null) => v == null ? null : typeof v === 'string' ? v.slice(0, 10)
  : `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
const wallTime = (v: Date | string | null) => v == null ? null : typeof v === 'string' ? v.slice(0, 16)
  : `${day(v)}T${pad(v.getHours())}:${pad(v.getMinutes())}`;
const iso = (v: Date | string | null) => v == null ? null : new Date(v).toISOString();

export function itemJson(r: any) {
  return {
    id: r.id, kind: r.kind, title: r.title, detail: r.detail, owners: r.owners ?? [],
    dueDate: day(r.due_date), dueText: r.due_text, meetingAt: wallTime(r.meeting_at),
    confidence: r.confidence, origin: r.origin, status: r.status, autoPosted: r.auto_posted ?? false,
    noteId: r.note_id, decidedBy: r.decided_by_name ?? null, decidedAt: iso(r.decided_at), createdAt: iso(r.created_at),
    source: { kind: r.source_kind, label: r.source_label }, messageCount: r.message_count ?? null,
    firstSentAt: iso(r.first_sent_at),
  };
}

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > limit) throw new ChatInboxError(413, '檔案太大了。');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new ChatInboxError(413, '檔案太大了。');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new ChatInboxError(415, '請用 JSON 送出。');
  try {
    const value = JSON.parse(await readBody(req, 16 * 1024));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) {
    if (error instanceof ChatInboxError) throw error;
  }
  throw new ChatInboxError(400, '送出的資料格式不對。');
}

const cleanText = (v: unknown, max: number, field: string, allowEmpty = false) => {
  if (typeof v !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)) throw new ChatInboxError(400, `${field}格式不對。`);
  const t = v.trim();
  if ((!t && !allowEmpty) || Array.from(t).length > max) throw new ChatInboxError(400, `${field}要 ${allowEmpty ? 0 : 1} 到 ${max} 字。`);
  return t;
};

export function createChatInboxRoutes({ teams, chat, auth, origin }: {
  teams: TeamsLike; chat: ChatInboxStore; auth: AuthLike; origin: string;
}) {
  async function route(req: IncomingMessage, res: ServerResponse, url: URL, send: Send) {
    const match = /^\/api\/teams\/([0-9a-f-]+)\/chat-inbox(?:\/(.*))?$/.exec(url.pathname);
    const teamId = match?.[1] ?? '';
    if (!UUID.test(teamId)) return send(res, 404, { error: '找不到這個小組。' });
    if (req.headers.authorization !== undefined) return send(res, 401, { error: '聊天收件匣只開放組員登入使用。' });
    const post = req.method === 'POST';
    if (post && (req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site')) {
      return send(res, 403, { error: '請從這個網站送出操作。' });
    }
    const token = auth.teamToken(req);
    if (!await teams.session(token)) return send(res, 401, { error: '請先登入。' });
    const team = await teams.get(token, teamId);
    if (!team) return send(res, 404, { error: '找不到這個小組。' });
    const rest = match?.[2] ?? '';

    if (!rest && !post) {
      const status = (url.searchParams.get('status') ?? 'proposed') as ChatStatus;
      if (!STATUSES.includes(status)) return send(res, 400, { error: '不認得這個分頁。' });
      const after = url.searchParams.get('after');
      if (after && !UUID.test(after)) return send(res, 400, { error: '分頁位置格式不對。' });
      const [items, sources] = await Promise.all([chat.inbox(token, teamId, status, after), chat.status(token, teamId)]);
      return send(res, 200, {
        items: items.map(itemJson),
        sources: sources.map(s => ({
          id: s.source_id, kind: s.source_kind, label: s.label, enabled: s.enabled,
          pending: s.pending, running: s.running, failed: s.failed, lastMessageAt: iso(s.last_message_at),
        })),
      });
    }

    const itemMatch = /^items\/([0-9a-f-]+)\/(source|post|unpost|dismiss|restore|edit)$/.exec(rest);
    if (itemMatch) {
      const [, itemId, action] = itemMatch;
      if (!UUID.test(itemId)) return send(res, 404, { error: '找不到這一項。' });
      if (action === 'source') {
        if (post) return send(res, 405, { error: '不支援此操作。' });
        const rows = await chat.sources(token, teamId, itemId);
        if (!rows.length) return send(res, 404, { error: '找不到這一項。' });
        return send(res, 200, {
          messages: rows.map(m => ({
            at: iso(m.sent_at), speaker: m.speaker, body: m.body, kind: m.kind, linked: m.linked,
            url: m.source_kind === 'discord' && m.guild_id && m.channel_id && /^\d+$/.test(m.external_key)
              ? `https://discord.com/channels/${m.guild_id}/${m.channel_id}/${m.external_key}` : null,
          })),
        });
      }
      if (!post) return send(res, 405, { error: '不支援此操作。' });
      if (action === 'edit') {
        const body = await readJson(req);
        if (!CHAT_KINDS.includes(body.kind as never)) return send(res, 400, { error: '不認得這個類型。' });
        const row = await chat.edit(token, teamId, itemId, body.kind as never,
          cleanText(body.title, 120, '標題'), cleanText(body.detail ?? '', 1000, '細節', true));
        return send(res, 200, { item: itemJson(row) });
      }
      const row = await chat[action as 'post' | 'unpost' | 'dismiss' | 'restore'](token, teamId, itemId);
      return send(res, 200, { item: itemJson(row) });
    }

    if (rest === 'line-upload' && post) {
      const text = await readBody(req, MAX_EXPORT_BYTES + 1024);
      let parsed;
      try {
        parsed = parseLineExport(text);
      } catch (error) {
        if (error instanceof LineExportError) return send(res, error.code === 'too_large' ? 413 : 400, { error: error.message });
        throw error;
      }
      let label = parsed.title ?? 'LINE 群組';
      const header = req.headers['x-chat-label'];
      if (typeof header === 'string' && header) {
        try { label = cleanText(decodeURIComponent(header), 80, '群組名稱'); } catch { return send(res, 400, { error: '群組名稱格式不對。' }); }
      }
      label = Array.from(label).slice(0, 80).join('');
      const result = await chat.uploadLine(token, teamId, label, text, parsed.messages);
      if (!result) return send(res, 404, { error: '找不到這個小組。' });
      return send(res, 200, { ...result, label, firstDay: parsed.firstDay, lastDay: parsed.lastDay, stats: parsed.stats });
    }

    if (rest === 'discord') {
      if (!post) {
        const channels = await chat.discordChannels(token, teamId);
        return send(res, 200, { canManage: team.role === 'owner', channels: channels.map(c => ({
          channelId: c.channel_id, enabled: c.enabled, label: c.label ?? null,
          url: `https://discord.com/channels/${c.guild_id}/${c.channel_id}`,
        })) });
      }
      if (team.role !== 'owner') return send(res, 403, { error: '只有這一組的管理員可以開關 Discord 頻道。' });
      const body = await readJson(req);
      if (typeof body.channelId !== 'string' || !/^\d{5,25}$/.test(body.channelId) || typeof body.enabled !== 'boolean') {
        return send(res, 400, { error: '送出的資料格式不對。' });
      }
      if (!await chat.setDiscordSource(token, teamId, body.channelId, body.enabled)) {
        return send(res, 404, { error: '這個頻道還沒用 /link-team 綁定到這一組。' });
      }
      return send(res, 200, { ok: true });
    }

    const retry = /^sources\/([0-9a-f-]+)\/retry$/.exec(rest);
    if (retry && post && UUID.test(retry[1])) {
      return send(res, 200, { requeued: await chat.retry(token, teamId, retry[1]) });
    }
    return send(res, 404, { error: '找不到這個頁面。' });
  }

  return {
    matches: (url: URL) => /^\/api\/teams\/[0-9a-f-]+\/chat-inbox(?:\/|$)/.test(url.pathname),
    async handle(req: IncomingMessage, res: ServerResponse, url: URL, send: Send) {
      try {
        return await route(req, res, url, send);
      } catch (error: any) {
        if (error instanceof ChatInboxError) return send(res, error.status, { error: error.message });
        if (error?.status === 409) return send(res, 409, { error: '白板剛好有人在改，請再試一次。' });
        if (error?.code === 'P4290') return send(res, 429, { error: '上傳太頻繁了，請過一陣子再試。' });
        if (error?.code === '22023') return send(res, 400, { error: '匯出檔內容太多，請分段匯出。' });
        console.error('chat-inbox', error?.code ?? '', error?.message ?? error);
        return send(res, 503, { error: '服務暫時無法使用，請稍後再試。' });
      }
    },
  };
}
