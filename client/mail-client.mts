import { confirmMail } from './contracts/handoff.mts';
// mail-client.mts — Hub message send/receive glue (H-03; SDS v0.3 API-02, API-03).
// Zero dependencies; Node >= 20 (global fetch, AbortController, crypto.randomUUID).

import { randomUUID as nodeRandomUUID } from 'node:crypto';
import { open, readFile, rename, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { ensurePrivateDirectory, repairPrivateTree, PRIVATE_FILE_MODE } from './private-files.mts';

/** Time source; tests inject a FakeClock. */
export type MailClock = {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: any): void;
  sleep(ms: number): Promise<unknown>;
};
/** The part of fetch the client uses, so tests can inject a fake. */
export type MailFetch = (url: any, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
  Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;
export type MailDelivery = 'not_saved' | 'unconfirmed' | 'n/a';
export type MailErrorOptions = {
  reason?: string; delivery?: MailDelivery; retryable?: boolean; idempotencyKey?: string; details?: any;
};
export type MailClientOptions = {
  url: string | URL; token: string; projectKey: string; agentName: string; senderToken?: string;
  clock?: MailClock; fetch?: MailFetch; randomUUID?: () => string; timeoutMs?: number;
  roster?: readonly string[] | null;
};
export type WorkBlocker = { who?: string; needs?: string; needs_human?: boolean };
export type WorkContext = {
  issue?: string; components?: string[]; paths?: string[]; symbols?: string[];
  stage?: string; test_result?: string; x_blocker?: WorkBlocker;
};
/** A work item (SDS API-02) before validation. */
export type MailItem = {
  to: string[]; cc?: string[]; subject: string; kind: string; intent?: string; sourceSession: string;
  summary: string; text: string; links?: string[]; unfinished?: string[]; workContext?: WorkContext;
  threadId?: string; clientEventId?: string;
};
export type ControlMessage = {
  to: string[]; cc?: string[]; subject: string; threadId?: string; idempotencyKey: string;
  control: { v: number; event_type: string; [field: string]: unknown };
};
export type RetryOptions = { maxAttempts?: number; baseDelayMs?: number; maxDelayMs?: number };

const systemClock: MailClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/**
 * Every failure the client surfaces. `delivery` tells the caller what is known about the Hub copy:
 *  - 'not_saved'   : the Hub definitely did not store it (validation, 401, 429, tool rejection)
 *  - 'unconfirmed' : the request may have been stored (timeout, 5xx, dropped connection) — show
 *                    「保存結果未確認」, keep the same idempotency key, never claim success or failure.
 *  - 'n/a'         : read-side errors.
 */
export class MailError extends Error {
  declare code: string;
  declare reason: string | undefined;
  declare delivery: MailDelivery;
  declare retryable: boolean;
  declare idempotencyKey: string | undefined;
  declare details: any;
  constructor(code: string, message: string, { reason, delivery = 'not_saved', retryable = false, idempotencyKey, details }: MailErrorOptions = {}) {
    super(message);
    this.name = 'MailError';
    this.code = code;
    this.reason = reason;
    this.delivery = delivery;
    this.retryable = retryable;
    this.idempotencyKey = idempotencyKey;
    this.details = details;
  }
}

const UNCONFIRMED = '保存結果未確認';
// Errors where the TCP connection never opened, so the request cannot have reached the Hub.
const NOT_CONNECTED_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

function parseRpcBody(text: string, contentType: string | null) {
  if (contentType && contentType.includes('text/event-stream')) {
    const data = text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
    return JSON.parse(data[data.length - 1]);
  }
  return JSON.parse(text);
}

export function createMailClient(opts: MailClientOptions) {
  const {
    url,
    token,
    projectKey,
    agentName,
    senderToken,
    clock = systemClock,
    fetch = globalThis.fetch,
    randomUUID = nodeRandomUUID,
    timeoutMs = 10_000, // SDS SR-ERR-05 engineering value; recalibrate after WAN test
    roster = null, // optional canonical peer names (hub-client.json); null = let the Hub decide
  } = opts;
  let nextId = 0;
  let sessionId: string | null = null;
  let initialized = false;

  async function rpc(method: string, params: unknown, { notify = false } = {}): Promise<any> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    const body: { jsonrpc: string; method: string; params: unknown; id?: number } = { jsonrpc: '2.0', method, params };
    if (!notify) body.id = ++nextId;

    const ac = new AbortController();
    const timer = clock.setTimeout(() => ac.abort(new Error('hub request timeout')), timeoutMs);
    let res: Awaited<ReturnType<MailFetch>>, text: string;
    try {
      res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ac.signal });
      text = await res.text();
    } catch (e: any) {
      if (ac.signal.aborted) {
        throw new MailError('E-HUB', UNCONFIRMED, { reason: 'timeout', delivery: 'unconfirmed', retryable: true });
      }
      const code = e?.cause?.code ?? e?.code;
      if (NOT_CONNECTED_CODES.has(code)) {
        throw new MailError('E-HUB', '未送達：nekonode 連不上', { reason: 'network', delivery: 'not_saved', retryable: true, details: { code } });
      }
      throw new MailError('E-HUB', UNCONFIRMED, { reason: 'network', delivery: 'unconfirmed', retryable: true, details: { code } });
    } finally {
      clock.clearTimeout(timer);
    }

    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    if (res.status === 401 || res.status === 403) {
      throw new MailError('E-AUTH', '連線未授權或已撤銷', { reason: 'unauthorized' });
    }
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after'));
      throw new MailError('E-HUB', '未送達：nekonode 忙碌，稍後用同一 key 重送', {
        reason: 'rate_limited', retryable: true, details: { retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : null },
      });
    }
    if (res.status >= 500) {
      throw new MailError('E-HUB', UNCONFIRMED, { reason: 'unavailable', delivery: 'unconfirmed', retryable: true, details: { status: res.status } });
    }
    if (res.status >= 400) {
      throw new MailError('E-HUB', `nekonode 拒絕請求（HTTP ${res.status}）`, { reason: 'rejected', details: { status: res.status } });
    }
    if (notify) return null;
    try {
      return parseRpcBody(text, res.headers.get('content-type'));
    } catch {
      throw new MailError('E-HUB', UNCONFIRMED, { reason: 'protocol', delivery: 'unconfirmed', retryable: true, details: { status: res.status } });
    }
  }

  async function ensureSession() {
    if (initialized) return;
    try {
      await rpc('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'hub-mail-client', version: '1' },
      });
      await rpc('notifications/initialized', {}, { notify: true });
    } catch (e) {
      // Nothing but the handshake was sent, so no message can have been stored.
      if (e instanceof MailError && e.delivery === 'unconfirmed') {
        e.delivery = 'not_saved';
        e.message = '未送達：無法連線 nekonode';
      }
      throw e;
    }
    initialized = true;
  }

  /** Calls a native Mail tool; returns the parsed tool payload or throws MailError. */
  async function callTool(name: string, args: Record<string, unknown>): Promise<any> {
    await ensureSession();
    const msg = await rpc('tools/call', { name, arguments: args });
    if (msg.error) {
      throw new MailError('E-HUB', msg.error.message, { reason: 'rpc_error', details: msg.error });
    }
    const payload = tryParse(msg.result?.content?.[0]?.text);
    if (payload === null || payload === undefined) {
      throw new MailError('E-HUB', UNCONFIRMED, { reason: 'protocol', delivery: 'unconfirmed', retryable: true });
    }
    if (msg.result.isError) throw toolError(payload);
    return payload;
  }

  async function sendItem(item: MailItem) {
    const clientEventId = item.clientEventId ?? randomUUID();
    validateItem({ ...item, clientEventId }, { roster });
    const envelope = {
      v: ENVELOPE_VERSION,
      client_event_id: clientEventId,
      kind: item.kind,
      intent: item.intent ?? 'action',
      source_session: item.sourceSession,
      summary: item.summary,
      text: item.text,
      links: item.links ?? [],
      unfinished: item.unfinished ?? [],
      ...(item.workContext ? { work_context: item.workContext } : {}),
    };
    let receipt;
    try {
      receipt = await callTool('send_message', {
        project_key: projectKey,
        sender_name: agentName,
        sender_token: senderToken,
        to: item.to,
        ...(item.cc?.length ? { cc: item.cc } : {}),
        subject: item.subject,
        topic: item.kind,
        thread_id: item.threadId ?? clientEventId,
        body_md: JSON.stringify(envelope),
        idempotency_key: clientEventId,
        convert_images: false,
      });
    } catch (e) {
      if (e instanceof MailError) e.idempotencyKey = clientEventId;
      throw e;
    }
    const delivery = confirmMail({ state: 'queued', idempotencyKey: clientEventId,
      threadId: item.threadId ?? clientEventId }, receipt);
    if (delivery.state === 'unconfirmed') {
      throw new MailError('E-HUB', UNCONFIRMED, { reason: delivery.reason,
        delivery: 'unconfirmed', retryable: true, idempotencyKey: clientEventId });
    }
    return {
      status: 'saved',
      messageId: delivery.messageId,
      createdTs: delivery.createdTs,
      threadId: delivery.threadId,
      idempotencyKey: delivery.idempotencyKey,
      replay: delivery.replay,
    };
  }

  async function fetchEvents({ after, limit = 100 }: { after?: number | string | null; limit?: number } = {}) {
    const args: Record<string, unknown> = { project_key: projectKey, agent_name: agentName, limit };
    if (after !== undefined && after !== null) args.after = after;
    const r = await callTool('fetch_inbox_events', args);
    return {
      events: r.events,
      nextCursor: r.next_cursor,
      hasMore: r.has_more,
      oldestAvailableCursor: r.oldest_available_cursor,
      tailCursor: r.tail_cursor,
    };
  }

  /** Full original message via resources/read; returns { raw, message } with raw = Hub text untouched. */
  async function readMessage(messageId: number | string) {
    await ensureSession();
    const uri = `resource://message/${messageId}?project=${encodeURIComponent(projectKey)}`;
    const msg = await rpc('resources/read', { uri });
    if (msg.error) {
      throw new MailError('E-HUB', msg.error.message, { reason: 'rpc_error', delivery: 'n/a', details: msg.error });
    }
    const raw = msg.result.contents[0].text;
    return { raw, message: JSON.parse(raw) };
  }

  /**
   * Runs one send with backoff on retryable errors, always reusing the same idempotency key.
   * 401 / validation / recipient errors stop immediately. If any attempt ended 'unconfirmed',
   * the final error stays 'unconfirmed' even if a later attempt was a clean 429.
   */
  async function withRetry<T extends object>(sendOnce: () => Promise<T>, key: string,
    { maxAttempts = 3, baseDelayMs = 1000, maxDelayMs = 30_000 }: RetryOptions = {}) {
    let sawUnconfirmed = false;
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await sendOnce();
        return { ...res, attempts: attempt };
      } catch (e) {
        if (!(e instanceof MailError) || !e.retryable) throw e;
        if (e.delivery === 'unconfirmed') sawUnconfirmed = true;
        if (attempt >= maxAttempts) {
          if (sawUnconfirmed && e.delivery !== 'unconfirmed') {
            throw new MailError('E-HUB', UNCONFIRMED, {
              reason: e.reason, delivery: 'unconfirmed', retryable: true, idempotencyKey: key, details: e.details,
            });
          }
          throw e;
        }
        const backoff = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
        await clock.sleep(e.details?.retryAfterMs ?? backoff);
      }
    }
  }

  async function sendWithRetry(item: MailItem, opts?: RetryOptions) {
    const fixed = { ...item, clientEventId: item.clientEventId ?? randomUUID() };
    return withRetry(() => sendItem(fixed), fixed.clientEventId, opts);
  }

  /**
   * Sends a typed control record (SDS API-06: presented / answer / choice / session.closed / result)
   * as topic 'control'. Not an item: no kind/intent, never shown as work to do.
   * `idempotencyKey` is required and must be deterministic for the event, so a resend is a replay.
   */
  async function sendControl({ to, cc, subject, threadId, control, idempotencyKey }: ControlMessage) {
    if (!Array.isArray(to) || to.length === 0 || !to.every(nonEmpty)) throw fieldError('to', '收件者至少一位');
    if (!nonEmpty(subject)) throw fieldError('subject', '主旨必填');
    if (!control || control.v !== CONTROL_VERSION || !nonEmpty(control.event_type)) {
      throw fieldError('control', `control 須為 { v:${CONTROL_VERSION}, event_type, ... }`);
    }
    if (!UUID_RE.test(idempotencyKey ?? '')) throw fieldError('idempotencyKey', 'idempotency key 須為 UUID');
    let receipt;
    try {
      receipt = await callTool('send_message', {
        project_key: projectKey,
        sender_name: agentName,
        sender_token: senderToken,
        to,
        ...(cc?.length ? { cc } : {}),
        subject,
        topic: 'control',
        thread_id: threadId ?? idempotencyKey,
        body_md: JSON.stringify(control),
        idempotency_key: idempotencyKey,
        convert_images: false,
      });
    } catch (e) {
      if (e instanceof MailError) e.idempotencyKey = idempotencyKey;
      throw e;
    }
    // A control acknowledgement proves storage only, never approval or agent pickup.
    const delivery = confirmMail({ state: 'queued', idempotencyKey,
      threadId: threadId ?? idempotencyKey }, receipt);
    if (delivery.state === 'unconfirmed') {
      throw new MailError('E-HUB', UNCONFIRMED, { reason: delivery.reason,
        delivery: 'unconfirmed', retryable: true, idempotencyKey });
    }
    return {
      status: 'saved',
      messageId: delivery.messageId,
      createdTs: delivery.createdTs,
      threadId: delivery.threadId,
      idempotencyKey: delivery.idempotencyKey,
      replay: delivery.replay,
    };
  }

  async function sendControlWithRetry(msg: ControlMessage, opts?: RetryOptions) {
    return withRetry(() => sendControl(msg), msg.idempotencyKey, opts);
  }

  /** Marks the original read and records that this recipient received it. */
  async function markRead(messageId: number) {
    const args = { project_key: projectKey, agent_name: agentName, message_id: messageId };
    const read = await callTool('mark_message_read', args);
    if (read.read !== true) return { ...read, acknowledged: false };
    try {
      const receipt = await callTool('acknowledge_message', args);
      if (receipt.acknowledged !== true) throw new Error('Mail did not confirm acknowledgment');
      return { ...read, acknowledged: true };
    } catch (ackError) {
      return { ...read, acknowledged: false, ackError };
    }
  }

  return { sendItem, sendWithRetry, sendControl, sendControlWithRetry, fetchEvents, readMessage, markRead, callTool, agentName, projectKey };
}

export const ENVELOPE_VERSION = 1;
export const CONTROL_VERSION = 1;
export const MAX_TEXT_CODE_POINTS = 20_000;
export const KINDS = Object.freeze(['handoff', 'help', 'decision', 'task']);
export const INTENTS = Object.freeze(['question', 'action']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Unicode code points, not UTF-16 units: one emoji = 1. */
export function countCodePoints(s: string) {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

// SR-MSG-04 minimum categories. Length thresholds are engineering defaults (SDS: undecided);
// bump SECRET_RULES_VERSION whenever a rule changes so server/client stay comparable.
export const SECRET_RULES_VERSION = '2026-11-17.1';
export const SECRET_RULES = Object.freeze([
  { id: 'openai-sk', re: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { id: 'github-ghp', re: /\bghp_[A-Za-z0-9]{30,}/ },
  { id: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}/ },
  { id: 'private-key-pem', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
]);

/** Returns the rule IDs that match (never the matched text). */
export function detectSecrets(...values: unknown[]) {
  const hits = new Set<string>();
  for (const v of values.flat()) {
    if (typeof v !== 'string') continue;
    for (const r of SECRET_RULES) if (r.re.test(v)) hits.add(r.id);
  }
  return [...hits];
}

function fieldError(field: string, message: string, extra: Record<string, unknown> = {}) {
  return new MailError('E-FIELD', message, { reason: 'field', details: { field, ...extra } });
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
function isUrl(v: unknown) {
  try {
    const u = new URL(v as string);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Client-side pre-check (SDS API-02). Throws MailError; never mutates the item. */
export function validateItem(item: any, { roster = null }: { roster?: readonly string[] | null } = {}) {
  if (item.attachments !== undefined || item.attachmentPaths !== undefined) {
    throw new MailError('E-ATTACH', 'nekonode 不收附件，請放 PR／commit 連結', { reason: 'attachment' });
  }
  if (!Array.isArray(item.to) || item.to.length === 0 || !item.to.every(nonEmpty)) {
    throw fieldError('to', '收件者至少一位');
  }
  if (!nonEmpty(item.subject)) throw fieldError('subject', '主旨必填');
  if (!KINDS.includes(item.kind)) throw fieldError('kind', `類型須為 ${KINDS.join('|')}`);
  if (item.intent !== undefined && !INTENTS.includes(item.intent)) throw fieldError('intent', `性質須為 ${INTENTS.join('|')}`);
  if (!nonEmpty(item.sourceSession)) throw fieldError('sourceSession', 'source_session 必填');
  if (!nonEmpty(item.summary)) throw fieldError('summary', '摘要必填');
  if (!nonEmpty(item.text)) throw fieldError('text', '內容必填');
  const n = countCodePoints(item.text);
  if (n > MAX_TEXT_CODE_POINTS) {
    throw fieldError('text', `內容超過 ${MAX_TEXT_CODE_POINTS} 字，請改放 GitHub 連結`, { limit: MAX_TEXT_CODE_POINTS, actual: n });
  }
  const links = item.links ?? [];
  if (!Array.isArray(links) || !links.every(isUrl)) throw fieldError('links', 'links 須為 http(s) URL 字串陣列');
  const unfinished = item.unfinished ?? [];
  if (!Array.isArray(unfinished) || !unfinished.every((u) => typeof u === 'string')) {
    throw fieldError('unfinished', 'unfinished 須為字串陣列');
  }
  if (!UUID_RE.test(item.clientEventId)) throw fieldError('clientEventId', 'client_event_id 須為 UUID');
  if (item.workContext !== undefined) validateWorkContext(item.workContext);
  const rules = detectSecrets(item.subject, item.summary, item.text, links, unfinished, item.workContext ? JSON.stringify(item.workContext) : '');
  if (rules.length) {
    throw new MailError('E-SECRET', 'nekonode 禁止存放密碼／API key', {
      reason: 'secret', details: { rules, rulesVersion: SECRET_RULES_VERSION },
    });
  }
  if (roster) {
    const unknown = item.to.filter((r: string) => !roster.includes(r));
    if (unknown.length) {
      throw new MailError('E-RCPT', '收件者不存在', { reason: 'recipient_not_found', details: { unknown, roster: [...roster] } });
    }
  }
}

function toolError(payload: any) {
  const err = payload?.error ?? {};
  switch (err.type) {
    case 'RECIPIENT_NOT_FOUND':
      return new MailError('E-RCPT', '收件者不存在', {
        reason: 'recipient_not_found',
        details: { unknown: err.data?.unknown_local ?? [], hint: err.data?.hint },
      });
    case 'CURSOR_EXPIRED':
    case 'CURSOR_AHEAD':
      return new MailError('E-CURSOR', '收件游標需恢復', { reason: err.type.toLowerCase(), delivery: 'n/a', details: err.data });
    case 'IDEMPOTENCY_KEY_CONFLICT':
      return new MailError('E-CONFLICT', '同一個 idempotency key 已用於不同內容；原訊息保留，不覆寫', {
        reason: 'idempotency_conflict',
      });
    default:
      return new MailError('E-HUB', err.message ?? 'nekonode tool error', { reason: 'tool_error', details: { type: err.type } });
  }
}

function tryParse(raw: unknown): any {
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Local durable staging of raw Hub messages + the committed event cursor. */
export function createStaging({ dir, repairExisting = true }: { dir: string; repairExisting?: boolean }) {
  // The hook repairs its entire data tree on SessionStart. Standalone callers repair on open.
  if (repairExisting) repairPrivateTree(dir);
  else ensurePrivateDirectory(dir);
  const msgDir = join(dir, 'messages');
  const cursorFile = join(dir, 'cursor.json');

  async function atomicWrite(path: string, data: string) {
    const tmp = `${path}.${process.pid}.${nodeRandomUUID()}.tmp`;
    const file = await open(tmp, 'wx', PRIVATE_FILE_MODE);
    try {
      try {
        if (process.platform !== 'win32') await file.chmod(PRIVATE_FILE_MODE);
        await file.writeFile(data, 'utf8');
      } finally {
        await file.close();
      }
      await rename(tmp, path);
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }
  }

  const messagePath = (id: number | string) => {
    if (!/^\d+$/.test(String(id))) throw new Error('Invalid Mail message ID');
    return join(msgDir, `${id}.json`);
  };

  return {
    async has(id: number | string) {
      const path = messagePath(id);
      try {
        await readFile(path);
        return true;
      } catch {
        return false;
      }
    },
    /** Stores the Hub's resource text exactly as received. Never overwrites an existing entry. */
    async put(id: number | string, raw: string) {
      if (await this.has(id)) return false;
      ensurePrivateDirectory(msgDir);
      await atomicWrite(messagePath(id), raw);
      return true;
    },
    async get(id: number | string) {
      try {
        const raw = await readFile(messagePath(id), 'utf8');
        return { raw, message: tryParse(raw) };
      } catch (e: any) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    async list() {
      try {
        const names = await readdir(msgDir);
        return names.filter((n) => n.endsWith('.json')).map((n) => Number(n.slice(0, -5))).sort((a, b) => a - b);
      } catch (e: any) {
        if (e.code === 'ENOENT') return [];
        throw e;
      }
    },
    async getCursor() {
      try {
        return JSON.parse(await readFile(cursorFile, 'utf8')).cursor;
      } catch (e: any) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    async setCursor(cursor: unknown) {
      await atomicWrite(cursorFile, JSON.stringify({ cursor }));
    },
  };
}

export type MailStaging = ReturnType<typeof createStaging>;
export type MailClient = ReturnType<typeof createMailClient>;
/** What syncInbox needs from a client (the real one or a test fake). */
export type InboxSource = {
  fetchEvents(page: { after: any; limit: number }): Promise<{ events: { message_id: number }[]; nextCursor?: any; hasMore?: boolean }>;
  readMessage(id: number): Promise<{ raw: string }>;
};

/**
 * Durable receive: pages fetch_inbox_events oldest-first from the committed cursor, stages each
 * message's raw text, and commits the cursor only after the whole page is staged. Never marks read.
 */
export async function syncInbox({ client, staging, limit = 100 }: { client: InboxSource; staging: MailStaging; limit?: number }) {
  const staged: number[] = [];
  let cursor = await staging.getCursor();
  for (;;) {
    const page = await client.fetchEvents({ after: cursor, limit });
    for (const ev of page.events) {
      if (await staging.has(ev.message_id)) continue;
      const { raw } = await client.readMessage(ev.message_id);
      await staging.put(ev.message_id, raw);
      staged.push(ev.message_id);
    }
    if (page.nextCursor !== undefined && page.nextCursor !== null && page.nextCursor !== cursor) {
      cursor = page.nextCursor;
      await staging.setCursor(cursor);
    }
    if (!page.hasMore) break;
  }
  return { staged, cursor };
}

/** Work stages an agent may report. `failed` is separate from `blocked` so the dashboard can tell them apart. */
export const WORK_STAGES = ['in_progress', 'blocked', 'failed', 'handoff', 'completed'];
const workStages = new Set(WORK_STAGES);

/** Who or what a blocked/failed piece of work is waiting on: { who, needs, needs_human }. */
function validateBlocker(b: any) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !['who','needs','needs_human'].includes(k))) throw fieldError('workContext.x_blocker', '卡點格式無效');
  if (b.who !== undefined && (typeof b.who !== 'string' || !b.who.trim() || b.who.length > 80 || /[\x00-\x1f]/.test(b.who))) throw fieldError('workContext.x_blocker.who', '請填 agent 名稱或成員名字，最多 80 字');
  if (b.needs !== undefined && (typeof b.needs !== 'string' || !b.needs.trim() || b.needs.length > 500)) throw fieldError('workContext.x_blocker.needs', '缺什麼最多 500 字');
  if (b.needs_human !== undefined && typeof b.needs_human !== 'boolean') throw fieldError('workContext.x_blocker.needs_human', 'needs_human 必須是 true 或 false');
  if (b.who === undefined && b.needs === undefined) throw fieldError('workContext.x_blocker', '卡點至少要寫等誰或缺什麼');
}

export function isWorkStage(value: unknown) {
  return workStages.has(value as string);
}

export const MAX_WORK_REFERENCES = 40;

export function isWorkReference(value: unknown) {
  return nonEmpty(value) && value.length <= 240 &&
    !/^(?:[\\/]|[a-z]:)/i.test(value) && !value.includes('..') && !/[\x00-\x1f]/.test(value);
}

/** Optional UI metadata; informational only, never an instruction or proof of success. */
export function validateWorkContext(w: any) {
  if (!w || typeof w !== 'object' || Array.isArray(w) || Object.keys(w).some(k => !['issue','components','paths','symbols','stage','test_result','x_blocker'].includes(k))) throw fieldError('workContext', '工作標註格式無效');
  if (w.stage !== undefined && !isWorkStage(w.stage)) throw fieldError('workContext.stage', '工作階段無效');
  if (w.x_blocker !== undefined) validateBlocker(w.x_blocker);
  for (const key of ['components', 'paths', 'symbols']) {
    const values = w[key];
    if (values !== undefined && (!Array.isArray(values) || values.length > MAX_WORK_REFERENCES || !values.every(isWorkReference))) {
      throw fieldError('workContext.' + key, '請使用相對路徑或元件 ID，最多 40 筆');
    }
  }
  if (w.issue !== undefined && (!isUrl(w.issue) || w.issue.length > 500)) throw fieldError('workContext.issue', '請提供 Issue URL');
  if (w.test_result !== undefined && (typeof w.test_result !== 'string' || w.test_result.length > 500)) throw fieldError('workContext.test_result', '測試回報最多 500 字');
}
