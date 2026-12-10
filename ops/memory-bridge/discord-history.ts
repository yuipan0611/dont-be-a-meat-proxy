// discord-history.ts — design doc §4.7: backfill a project channel's earlier Discord chat into Hindsight.
//
// The memory bridge stays the only Hindsight writer: `main.mjs discord-backfill` runs this under the
// bridge's state-dir lock. One Hindsight document per channel per Taipei-time day,
// document_id discord-<channelId>-<YYYY-MM-DD>. Hindsight replaces a document on the same id, so a
// re-run converges; a day whose text did not change is not retained again (no extra LLM cost).
//
// Masking happens before anything leaves this process: secrets (Mail's SR-MSG-04 rules plus
// Discord/Slack/AWS/Google key shapes and `password=` style pairs), email addresses and phone
// numbers become [已遮蔽:<kind>]. Mentions become @display names, never raw Discord ids.
// Bot authors and system messages are skipped: bot notifications already reach Hindsight from Mail.

import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SECRET_RULES } from '../../client/mail-client.mjs';

const API = 'https://discord.com/api/v10';
const TZ_OFFSET_MS = 8 * 3600_000; // Asia/Taipei, no DST
const SNOWFLAKE = /^\d{17,20}$/;

export interface DiscordUser { id: string; username?: string; global_name?: string | null; bot?: boolean }
export interface DiscordMessage {
  id: string;
  type: number;
  content: string;
  timestamp: string;
  author: DiscordUser;
  member?: { nick?: string | null };
  mentions?: Array<DiscordUser & { member?: { nick?: string | null } }>;
  attachments?: unknown[];
}
export interface ChannelInfo { id: string; name: string; guildId: string }
export interface DayDocument {
  document_id: string;
  content: string;
  timestamp: string;
  context: string;
  metadata: Record<string, string>;
}

// ---------------------------------------------------------------- masking

const EXTRA_SECRET_RULES = [
  { id: 'discord-token', re: /\b[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,40}\b/ },
  { id: 'slack-token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/ },
  { id: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'google-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/i },
];
// "password: hunter2", "token=abc", "密碼：1234", {"password": "two words"} — keep the label, mask the whole value
// (a quoted value is consumed up to its closing quote, spaces included).
const LABELLED_SECRET = /((["']?)(?:password|passphrase|passwd|pwd|secret|client[_ -]?secret|token|access[_ -]?token|api[_ -]?key|密碼|金鑰|密鑰)\2\s*[:=：]\s*)("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|“[^”\n]*”?|「[^」\n]*」?|[^\s,;}\]]+)/gi;
// Tokens carried in URLs: ?token=…, &key=…, Discord webhook URLs.
const URL_SECRET_PARAM = /([?&](?:token|access_token|key|api_key|apikey|secret|sig|signature|code|password)=)[^&#\s]+/gi;
const DISCORD_WEBHOOK = /https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/gi;
// Taiwan national ID / resident certificate number.
const TW_ID = /\b[A-Z][1289]\d{8}\b/g;
// Card-like numbers: 13–19 digits, optional single spaces/dashes, Luhn-valid only.
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}
const PEM_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Taiwan mobile / landline and international numbers; needs 8+ digits so dates and versions survive.
const PHONE = /(?<![\w.])(?:\+?886[-\s]?|0)(?:9\d{2}[-\s]?\d{3}[-\s]?\d{3}|[2-8][-\s]?\d{3,4}[-\s]?\d{4})(?![\w.])|\+\d{1,3}[-\s]?\d{2,4}[-\s]?\d{3,4}[-\s]?\d{3,4}(?!\d)/g;

const globalRe = (re: RegExp) => new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
const SECRET_PATTERNS = [...SECRET_RULES, ...EXTRA_SECRET_RULES].map((r) => ({ id: r.id, re: globalRe(r.re) }));

/** Returns the text with secrets and personal data replaced, plus the kinds that were masked. */
export function maskSensitive(text: string): { text: string; masked: string[] } {
  const kinds = new Set<string>();
  let out = text.replace(PEM_BLOCK, () => { kinds.add('private-key-pem'); return '[已遮蔽:private-key-pem]'; });
  out = out.replace(DISCORD_WEBHOOK, () => { kinds.add('discord-webhook'); return '[已遮蔽:discord-webhook]'; });
  out = out.replace(URL_SECRET_PARAM, (_m, param) => { kinds.add('url-secret'); return `${param}[已遮蔽:secret]`; });
  // Labelled values first, so a whole quoted password is masked even when it starts with a token shape.
  out = out.replace(LABELLED_SECRET, (_m, label, _q, value) => {
    if (/^\[已遮蔽:[a-z-]+\]$/.test(value)) return label + value;
    kinds.add('labelled-secret');
    return `${label}[已遮蔽:secret]`;
  });
  for (const { id, re } of SECRET_PATTERNS) {
    out = out.replace(re, () => { kinds.add(id); return `[已遮蔽:${id}]`; });
  }
  out = out.replace(TW_ID, () => { kinds.add('tw-id'); return '[已遮蔽:tw-id]'; });
  out = out.replace(CARD, (m) => {
    const digits = m.replace(/\D/g, '');
    if (/^(\d)\1+$/.test(digits) || !luhn(digits)) return m;
    kinds.add('card');
    return '[已遮蔽:card]';
  });
  out = out.replace(EMAIL, () => { kinds.add('email'); return '[已遮蔽:email]'; });
  out = out.replace(PHONE, () => { kinds.add('phone'); return '[已遮蔽:phone]'; });
  return { text: out, masked: [...kinds].sort() };
}

// ---------------------------------------------------------------- formatting

const displayName = (u: DiscordUser, nick?: string | null) => (nick || u.global_name || u.username || '某位成員').replace(/\s+/g, ' ').trim();

/** Mentions → @name; channel/role mentions and custom emoji → readable text, never raw ids. */
export function renderContent(m: DiscordMessage): string {
  const names = new Map((m.mentions ?? []).map((u) => [u.id, displayName(u, u.member?.nick)]));
  let text = (m.content ?? '')
    .replace(/<@!?(\d+)>/g, (_s, id) => `@${names.get(id) ?? '某位成員'}`)
    .replace(/<@&\d+>/g, '@某個身分組')
    .replace(/<#\d+>/g, '#某個頻道')
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/\r\n?/g, '\n')
    .trim();
  const files = m.attachments?.length ?? 0;
  if (files) text = `${text}${text ? ' ' : ''}[附件 ${files} 個]`;
  return text;
}

/** Taipei-time date and HH:MM of an ISO timestamp. */
export function taipeiParts(iso: string): { date: string; time: string } {
  const d = new Date(Date.parse(iso) + TZ_OFFSET_MS).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
}

const isConversation = (m: DiscordMessage) => (m.type === 0 || m.type === 19) && !m.author?.bot;

/** Groups messages (any order) into one masked transcript document per Taipei day. */
export function buildDayDocuments(channel: ChannelInfo, messages: DiscordMessage[]): DayDocument[] {
  const sorted = messages.filter(isConversation).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  const days = new Map<string, { first: string; lines: string[]; masked: Set<string> }>();
  for (const m of sorted) {
    const body = renderContent(m);
    if (!body) continue;
    const { text, masked } = maskSensitive(body);
    const { date, time } = taipeiParts(m.timestamp);
    const day = days.get(date) ?? { first: m.timestamp, lines: [], masked: new Set<string>() };
    const who = maskSensitive(displayName(m.author, m.member?.nick)).text;
    day.lines.push(`[${time}] ${who}：${text.replace(/\n/g, '\n    ')}`);
    masked.forEach((k) => day.masked.add(k));
    days.set(date, day);
  }
  const channelName = maskSensitive(channel.name).text;
  return [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, day]) => ({
    document_id: `discord-${channel.id}-${date}`,
    content: [
      `Discord 頻道 #${channelName} 的聊天紀錄，${date}（台北時間），共 ${day.lines.length} 則。`,
      '這是以前的聊天，可能已經過時；和狀態、Issue 或 Agent Card 的最新內容衝突時，以最新內容為準。',
      ...(day.masked.size ? ['金鑰、密碼、email、電話等敏感內容已遮蔽。'] : []),
      '',
      ...day.lines,
    ].join('\n'),
    timestamp: day.first,
    context: 'discord-history',
    metadata: {
      source: 'discord',
      channel_id: channel.id,
      channel_name: channelName,
      date,
      message_count: String(day.lines.length),
      masked: [...day.masked].sort().join(','),
    },
  }));
}

// ---------------------------------------------------------------- Discord REST

export class DiscordHistoryError extends Error {
  code: string;
  status?: number;
  constructor(code: string, status?: number) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.code = code;
    this.status = status;
  }
}

type FetchFn = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createDiscordHistoryClient({ token, fetchFn = fetch, api = API, wait = sleep }:
  { token: string; fetchFn?: FetchFn; api?: string; wait?: (ms: number) => Promise<unknown> }) {
  const headers = { authorization: `Bot ${token}`, 'user-agent': 'DiscordBot (hub-memory-bridge, 1)' };
  async function get(path: string): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchFn(api + path, { headers, signal: AbortSignal.timeout(30_000) });
      if (res.status === 429 && attempt < 5) {
        const body: any = await res.json().catch(() => ({}));
        await wait(Math.ceil(Number(body?.retry_after ?? 1) * 1000) + 100);
        continue;
      }
      if (res.status === 401) throw new DiscordHistoryError('DISCORD_UNAUTHORIZED', 401);
      if (res.status === 403) throw new DiscordHistoryError('DISCORD_NO_ACCESS', 403); // View Channel / Read Message History missing
      if (res.status === 404) throw new DiscordHistoryError('DISCORD_CHANNEL_NOT_FOUND', 404);
      if (!res.ok) throw new DiscordHistoryError('DISCORD_HTTP', res.status);
      return res.json();
    }
  }
  return {
    /** Whether the application has the Message Content intent (flags GATEWAY_MESSAGE_CONTENT or _LIMITED). */
    async hasMessageContentIntent(): Promise<boolean> {
      const app = await get('/applications/@me');
      const flags = Number(app?.flags ?? 0);
      return (flags & ((1 << 19) | (1 << 18))) !== 0;
    },
    async channel(channelId: string): Promise<ChannelInfo> {
      if (!SNOWFLAKE.test(channelId)) throw new DiscordHistoryError('DISCORD_BAD_CHANNEL_ID');
      const c = await get(`/channels/${channelId}`);
      return { id: String(c.id), name: String(c.name ?? channelId), guildId: String(c.guild_id ?? '') };
    },
    /** Every message after `afterId` (exclusive), oldest first, 100 per request. The whole history is read on
     *  purpose: edits and deletions on any day must reach that day's document. A term project's channels are small. */
    async messagesAfter(channelId: string, afterId = '0', { onPage }: { onPage?: () => Promise<unknown> } = {}): Promise<DiscordMessage[]> {
      const all: DiscordMessage[] = [];
      let after = afterId;
      for (;;) {
        const page: DiscordMessage[] = await get(`/channels/${channelId}/messages?limit=100&after=${after}`);
        if (!Array.isArray(page) || page.length === 0) break;
        page.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        all.push(...page);
        after = page[page.length - 1].id;
        await onPage?.();
        if (page.length < 100) break;
      }
      return all;
    },
  };
}

/** Second line of defence: Message Content intent off → Discord returns empty content for others' messages. */
export function looksLikeContentIntentOff(messages: DiscordMessage[]): boolean {
  const human = messages.filter(isConversation);
  if (human.length < 5) return false;
  return human.every((m) => !m.content && !(m.attachments?.length));
}

// ---------------------------------------------------------------- state + run

export interface BackfillState { channels: Record<string, { days: Record<string, string> }> }

export async function loadState(dir: string): Promise<BackfillState> {
  try {
    const v = JSON.parse(await readFile(join(dir, 'discord-backfill.json'), 'utf8'));
    return v && typeof v.channels === 'object' ? v : { channels: {} };
  } catch (e: any) {
    if (e?.code === 'ENOENT') return { channels: {} };
    throw e;
  }
}

export async function saveState(dir: string, state: BackfillState): Promise<void> {
  const path = join(dir, 'discord-backfill.json');
  await writeFile(`${path}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface BackfillDeps {
  discord: ReturnType<typeof createDiscordHistoryClient>;
  hindsight: { retain: (bank: string, item: DayDocument) => Promise<unknown> };
  bank: string;
  guildId: string;
  dataDir: string;
  log: (o: Record<string, unknown>) => void;
  renewLock?: () => Promise<unknown>;
  heartbeatMs?: number;
  dryRun?: boolean;
}

/** Backfills each channel; returns per-channel counts. Stops at the first Hindsight failure (state keeps what succeeded). */
/** A day that had messages and now has none: retained under the same id so Hindsight replaces the old transcript. */
export function emptiedDayDocument(channel: ChannelInfo, date: string): DayDocument {
  const channelName = maskSensitive(channel.name).text;
  return {
    document_id: `discord-${channel.id}-${date}`,
    content: `Discord 頻道 #${channelName} 在 ${date}（台北時間）的聊天已經全部刪除，以前從這天記下的內容不再成立。`,
    timestamp: `${date}T00:00:00+08:00`,
    context: 'discord-history',
    metadata: { source: 'discord', channel_id: channel.id, channel_name: channelName, date, message_count: '0', masked: '' },
  };
}

const EMPTIED = 'emptied';

/**
 * Backfills each channel; returns per-channel counts. Stops at the first Hindsight failure (state keeps what succeeded).
 * The writer lease is renewed on a heartbeat for the whole run (pagination and long sync retains included), and
 * every state write is fenced by a renewal, so a superseded writer throws LockLostError instead of saving.
 */
export async function backfillChannels(channelIds: string[], d: BackfillDeps) {
  let lost: unknown = null;
  const fence = async () => {
    if (lost) throw lost;
    try { await d.renewLock?.(); } catch (e) { lost = e; throw e; }
  };
  const heartbeat = d.renewLock && !d.dryRun
    ? setInterval(() => { if (!lost) d.renewLock!().catch((e) => { lost = e; }); }, d.heartbeatMs ?? 15_000)
    : null;
  heartbeat?.unref?.();
  try {
    // Checked on the application itself: visible content alone is no proof (messages that mention the bot stay
    // readable without the intent), and a partial view must never overwrite complete transcripts.
    if (!(await d.discord.hasMessageContentIntent())) throw new DiscordHistoryError('DISCORD_MESSAGE_CONTENT_INTENT_OFF');
    const state = await loadState(d.dataDir);
    const results: Array<Record<string, unknown>> = [];
    for (const channelId of channelIds) {
      const channel = await d.discord.channel(channelId);
      if (!d.guildId || channel.guildId !== d.guildId) throw new DiscordHistoryError('DISCORD_CHANNEL_OUTSIDE_GUILD');
      const messages = await d.discord.messagesAfter(channelId, '0', { onPage: async () => { if (lost) throw lost; } });
      if (looksLikeContentIntentOff(messages)) throw new DiscordHistoryError('DISCORD_MESSAGE_CONTENT_INTENT_OFF');
      const docs = buildDayDocuments(channel, messages);
      const dates = new Set(docs.map((doc) => doc.metadata.date));
      const seen = (state.channels[channelId] ??= { days: {} }).days;
      // Without Read Message History Discord answers an empty list, not 403. So a day only counts as deleted when
      // this run could read some history of the channel; an empty history never replaces anything.
      const historyReadable = messages.length > 0;
      if (!historyReadable && Object.keys(seen).length) {
        d.log({ ev: 'discord_history_empty', channel_id: channelId, note: 'kept existing documents; check Read Message History' });
      }
      for (const date of historyReadable ? Object.keys(seen) : []) {
        if (!dates.has(date) && seen[date] !== EMPTIED) docs.push(emptiedDayDocument(channel, date));
      }
      let retained = 0;
      let unchanged = 0;
      let emptied = 0;
      for (const doc of docs) {
        const isEmpty = doc.metadata.message_count === '0';
        const hash = isEmpty ? EMPTIED : sha(doc.content);
        if (seen[doc.metadata.date] === hash) { unchanged++; continue; }
        if (isEmpty) emptied++; else retained++;
        if (d.dryRun) continue;
        await fence();
        await d.hindsight.retain(d.bank, doc);
        await fence();
        seen[doc.metadata.date] = hash;
        await saveState(d.dataDir, state);
        d.log({ ev: isEmpty ? 'discord_day_emptied' : 'discord_day_retained', channel_id: channelId, date: doc.metadata.date, messages: Number(doc.metadata.message_count), masked: doc.metadata.masked || undefined });
      }
      const r = { channel_id: channelId, messages: messages.length, days: dates.size, retained, emptied, unchanged, dry_run: d.dryRun || undefined };
      d.log({ ev: 'discord_channel_done', ...r });
      results.push(r);
    }
    return results;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}
