// notify-format.ts — turns one saved Mail message into a Discord notification (SR-NTF-02, AC-09.1).
// Pure functions; no I/O. Labels follow client/hub-hook.mjs (L-00) so Discord and the agent
// inbox say the same thing.

import { detectSecrets } from '../client/mail-client.mjs';
import { catLine, isLateNight, pickMood, type Mood } from './persona.ts';

export const SUMMARY_MAX = 200; // SRS §4.5 #9
export const CLOCK_STATUS = Object.freeze({
  unanswered: '未回答', approved: '已同意', rejected: '已拒絕', expired: '已逾時', invalidated: '已失效',
});
const KIND = Object.freeze({ handoff: '交接', help: '求助', decision: '決策', task: '任務' });
const INTENT = Object.freeze({ question: '問答', action: '動手請求' });

function parseBody(bodyMd) {
  try {
    const e = JSON.parse(bodyMd);
    return e && typeof e === 'object' && e.v === 1 ? e : null;
  } catch {
    return null;
  }
}

/** Code-point aware clip; never splits an emoji. */
export function clip(s: unknown, max: number) {
  const cps = [...String(s ?? '')];
  return cps.length <= max ? cps.join('') : `${cps.slice(0, max - 1).join('')}…`;
}

/**
 * Discord-safe text: neutralises @everyone/@here, user/role/channel mentions and markdown links.
 * Delivery also sends allowed_mentions: { parse: [] }, this is the second layer.
 */
export function escapeDiscord(s: unknown) {
  return String(s ?? '')
    .replace(/@(everyone|here)/g, '@​$1')
    .replace(/<(@[!&]?|#)(\d+)>/g, '<$1​$2>')
    .replace(/([\\*_~`|>\[\]()])/g, '\\$1');
}

const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** null = do not notify (HubClock control traffic, unknown control records). */
export function classifyMessage(message) {
  const env = parseBody(message.body_md);
  if (env?.kind === 'decision_status') return null;
  if (message.topic === 'control') {
    if (!env || env.event_type !== 'result') return null; // presented/choice/answer/session.closed are plumbing
    return build(message, `HubClock 通知：${CLOCK_STATUS[env.status] ?? env.status ?? '結果'}`,
      env.text ?? '', true);
  }
  if (!env || typeof env.kind !== 'string') return build(message, '格式不明', '（不是標準格式，請在 agent 收件匣查看原文）', false);
  const isReply = env.client_event_id && message.thread_id && env.client_event_id !== message.thread_id;
  let label;
  if (isReply) label = '回覆';
  else if (env.kind === 'handoff') label = '交接';
  else label = `${KIND[env.kind] ?? env.kind}／${INTENT[env.intent] ?? env.intent ?? ''}`.replace(/／$/, '');
  return build(message, label, env.summary || env.text || '', false, env.text, env.kind === 'decision' || message.topic === 'decision');
}

function build(message, label: string, rawSummary: string, isClockResult: boolean, fullText: string | null = null, isDecision = false) {
  // AC-09.1: no sensitive full text. If the summary looks like it carries a secret, hide it entirely.
  const hidden = detectSecrets(rawSummary, message.subject ?? '').length > 0;
  const summary = hidden ? '（摘要疑似含密鑰，已隱藏；請在 agent 收件匣查看）' : clip(oneLine(rawSummary), SUMMARY_MAX);
  return {
    label,
    sender: String(message.from ?? '?'),
    subject: hidden ? '（已隱藏）' : clip(oneLine(message.subject), 120),
    summary,
    text: fullText,
    mailId: message.id,
    createdTs: message.created_ts,
    isClockResult,
    isDecision,
  };
}

const TPE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
/** "2026-11-20 09:00（台北）" — built from parts so ICU spacing quirks never leak into IDs/tests. */
export function taipeiTime(iso: string | number | Date) {
  const p = Object.fromEntries(TPE.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}（台北）`;
}

/** A notification row as rendered (pg and memory stores both return this). */
export type NotificationRow = {
  label: string, sender: string, sender_member?: string | null, member_name?: string | null,
  recipient_agent?: string, recipientAgent?: string, subject?: string | null, summary?: string | null,
  mail_id?: number, mailId?: number, mail_created_at?: string, createdTs?: string,
};
/** boardUrl = Web App board link for the 打開白板 button (omitted = no button); nowMs = "now" for the late-night check. */
export type RenderOptions = { boardUrl?: string | null, nowMs?: number };
export type DiscordPayload = { content: string, components?: Array<{ type: 1, components: Array<Record<string, unknown>> }> };

const mailIdOf = (n: NotificationRow) => Number(n.mail_id ?? n.mailId ?? 0);
const whoFrom = (n: NotificationRow) => escapeDiscord(n.sender_member || n.sender || '有人');
/** Persona rule 1: the first sentence names the person. */
const greet = (n: NotificationRow) => (n.member_name ? `${escapeDiscord(n.member_name)}，` : '喵，');
const titleOf = (n: NotificationRow) => escapeDiscord(clip(n.subject || n.summary || '（沒有標題）', 80));

/** Only an http(s) URL becomes a link button; anything else is dropped. */
export function boardButton(boardUrl?: string | null): DiscordPayload['components'] {
  if (!boardUrl) return undefined;
  let url;
  try { url = new URL(boardUrl); } catch { return undefined; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  return [{ type: 1, components: [{ type: 2, style: 5, label: '打開白板', url: url.href }] }];
}

/** First sentence + mood for one notification. Plain language; no Mail ids or system words. */
export function describe(n: NotificationRow): { mood: Mood, line: string, extra: string | null } {
  const label = String(n.label ?? '');
  const from = whoFrom(n);
  const title = titleOf(n);
  if (label.startsWith('HubClock')) {
    const status = label.split('：')[1] ?? '';
    if (status === CLOCK_STATUS.approved) return { mood: 'proud', line: `「${title}」已經同意了，可以繼續往下做。`, extra: null };
    if (status === CLOCK_STATUS.rejected) return { mood: 'worried', line: `「${title}」這次沒有被同意，細節在白板上。`, extra: null };
    if (status === CLOCK_STATUS.unanswered) return { mood: 'worried', line: `「${title}」一直沒有人回答，細節在白板上。`, extra: null };
    if (status === CLOCK_STATUS.expired) return { mood: 'worried', line: `「${title}」等太久沒人回，已經逾時了。需要的話請再送一次。`, extra: null };
    return { mood: 'worried', line: `「${title}」的狀態變了（${escapeDiscord(status || '結果')}），細節在白板上。`, extra: null };
  }
  const action = label.includes('動手請求')
    ? '要不要讓它動手，請回到那台電腦上的 agent 那邊決定；Discord 這裡只負責通知，不能在這裡同意。'
    : null;
  if (label === '交接') return { mood: 'eager', line: `${from} 把一件事交接給你：「${title}」。`, extra: null };
  if (label === '回覆') return { mood: 'eager', line: `${from} 回你了：「${title}」。`, extra: null };
  if (label.startsWith('求助')) return { mood: 'attentive', line: `${from} 需要你幫忙：「${title}」。`, extra: action };
  if (label.startsWith('任務')) return { mood: 'eager', line: `${from} 交給你一個新任務：「${title}」。`, extra: action };
  if (label === '格式不明') return { mood: 'worried', line: `${from} 傳來一則我看不懂格式的訊息，請到 agent 收件匣看原文。`, extra: null };
  return { mood: 'playful', line: `${from} 傳來一則訊息：「${title}」。`, extra: action };
}

function moodAt(base: Mood, n: NotificationRow, nowMs?: number): Mood {
  const at = nowMs ?? Date.parse(n.mail_created_at ?? n.createdTs ?? '');
  return Number.isFinite(at) && isLateNight(at) ? pickMood([base, 'caring']) : base;
}

/**
 * One DM in yui貓's voice (persona v0.3 fixed template). Says who needs to do what, the summary,
 * and where to look; never the full text (AC-09.1).
 */
export function renderNotification(n: NotificationRow, opts: RenderOptions = {}): DiscordPayload {
  const { mood: base, line, extra } = describe(n);
  const mood = moodAt(base, n, opts.nowMs);
  // The title falls back to the summary (clipped to 80); show the summary itself unless the title
  // already says all of it. 格式不明 never puts the summary in its first sentence.
  const titleHasAll = !n.subject && [...String(n.summary ?? '')].length <= 80 && n.label !== '格式不明';
  const summary = n.summary && !titleHasAll ? `重點：${escapeDiscord(n.summary)}` : null;
  const content = [
    `${greet(n)}${line}`,
    summary,
    extra,
    `細節在白板上，agent 下次開工時也會自動讀到。${catLine(mood, mailIdOf(n))}`,
  ].filter(Boolean).join('\n');
  const components = boardButton(opts.boardUrl);
  return components ? { content, components } : { content };
}

/** Decision notification with Confirm / Reject buttons (SR-DEC-01～03, TC-20). */
export function renderDecisionNotification(n: NotificationRow, opts: RenderOptions = {}): DiscordPayload {
  const mood = moodAt('playful', n, opts.nowMs);
  const content = [
    `${greet(n)}有一件事要你拍板：「${titleOf(n)}」（${whoFrom(n)} 提的）。`,
    n.summary ? `重點：${escapeDiscord(n.summary)}` : null,
    `請按下面的「確認」或「駁回」，按鈕只能按一次（目前只有 YUI 能確認）。${catLine(mood, mailIdOf(n))}`,
  ].filter(Boolean).join('\n');

  const id = mailIdOf(n);
  const components: NonNullable<DiscordPayload['components']> = [
    {
      type: 1, // ActionRow
      components: [
        { type: 2, style: 3, label: '確認', custom_id: `decision:confirm:${id}` }, // Success
        { type: 2, style: 4, label: '駁回', custom_id: `decision:reject:${id}` }, // Danger
      ],
    },
    ...(boardButton(opts.boardUrl) ?? []),
  ];
  return { content, components };
}

/** The single "while you were away" digest (§4.5 #9): count + a short list, not each item. */
export function renderDigest(rows: NotificationRow[], { listMax = 5, boardUrl = null }: { listMax?: number, boardUrl?: string | null } = {}): DiscordPayload {
  const first = rows[0];
  const lines = [`${first ? greet(first) : '喵，'}你不在的時候有 ${rows.length} 則通知，我幫你整理好了（不會一則一則補發）：`];
  for (const r of rows.slice(0, listMax)) {
    lines.push(`• ${escapeDiscord(r.label)}｜${whoFrom(r)}｜${escapeDiscord(clip(r.subject || r.summary, 60))}`);
  }
  if (rows.length > listMax) lines.push(`…還有 ${rows.length - listMax} 則`);
  lines.push('細節在白板上，agent 開工時也會在收件匣讀到。');
  const components = boardButton(boardUrl);
  const content = lines.join('\n');
  return components ? { content, components } : { content };
}
