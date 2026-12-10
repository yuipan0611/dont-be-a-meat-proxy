// 聊天收件匣的 Discord 來源：定時把已開成來源的頻道新訊息讀進 public.chat_messages。
// 用 REST 讀（和 memory bridge 同一個讀法），不靠 Gateway 事件：bot 重開或斷線時不會漏訊息，cursor 記到哪讀到哪。
// 暫定：
//   - 剛打開（或關掉很久又打開）的頻道最多往回讀 3 天，不會把整個頻道歷史倒進來。
//   - 只收人講的話（一般訊息、回覆），其他 bot（包括 yui貓自己）和系統訊息不收。
//   - 訊息之後被編輯或刪除不會同步：收件匣的卡片有「在 Discord 開啟」可以看最新內容。

import {
  displayName, isConversation, looksLikeContentIntentOff, maskSensitive, renderContent, type ChannelInfo, type DiscordMessage,
} from '../../../ops/memory-bridge/discord-history.ts';

export interface DiscordSourceRow { id: string; channelId: string; guildId: string; cursor: string | null; label: string }
export interface IncomingMessage {
  externalKey: string; sentAt: Date; speaker: string; speakerRef: string; mentionRefs: string[];
  body: string; masked: string[]; kind: 'text' | 'media';
}
export interface DiscordSourceStore {
  /** 開著、到了該讀的時間的 Discord 來源（最久沒讀的優先）。 */
  discordDue(now: Date, limit: number): Promise<DiscordSourceRow[]>;
  /** 存新訊息（重複的略過）並更新 cursor、下次讀取時間、頻道名稱。回傳實際新增幾則。 */
  saveDiscord(a: { sourceId: string; messages: IncomingMessage[]; cursor: string | null; nextFetchAt: Date; label?: string }): Promise<number>;
  /** 讀取失敗：晚點再試，cursor 不動。 */
  deferDiscord(sourceId: string, nextFetchAt: Date): Promise<void>;
}
export interface DiscordHistory {
  hasMessageContentIntent(): Promise<boolean>;
  channel(channelId: string): Promise<ChannelInfo>;
  messagesAfter(channelId: string, afterId?: string, opts?: { maxPages?: number }): Promise<DiscordMessage[]>;
}

export interface DiscordSourceConfig { intervalMs: number; lookbackMs: number; maxPages: number; errorBackoffMs: number }
export const DEFAULT_DISCORD_SOURCE: DiscordSourceConfig = {
  intervalMs: 5 * 60_000, lookbackMs: 3 * 24 * 3600_000, maxPages: 5, errorBackoffMs: 60 * 60_000,
};

const DISCORD_EPOCH = 1420070400000n;
/** 某個時間點的最小 snowflake：拿來當「從這之後」的 after。 */
export function snowflakeAt(t: Date): string {
  const ms = BigInt(Math.max(0, t.getTime())) - DISCORD_EPOCH;
  return ms > 0n ? String(ms << 22n) : '0';
}
const later = (a: string, b: string) => (BigInt(a) > BigInt(b) ? a : b);

/** Discord 訊息 → 收件匣訊息（已遮蔽）。不是人講的話、或沒有內容的回傳 null。 */
export function toIncoming(m: DiscordMessage): IncomingMessage | null {
  if (!isConversation(m)) return null;
  const rendered = renderContent(m);
  if (!rendered) return null;
  const files = m.attachments?.length ?? 0;
  const body = maskSensitive(rendered);
  const who = maskSensitive(displayName(m.author, m.member?.nick));
  return {
    externalKey: String(m.id),
    sentAt: new Date(m.timestamp),
    speaker: Array.from(who.text).slice(0, 120).join(''),
    speakerRef: String(m.author.id),
    mentionRefs: (m.mentions ?? []).map(u => String(u.id)).slice(0, 50),
    body: Array.from(body.text).slice(0, 8000).join(''),
    masked: [...new Set([...body.masked, ...who.masked])].sort(),
    // 只有附件、沒有文字：當成媒體訊息，分類前就會被規則略過。
    kind: files && !(m.content ?? '').trim() ? 'media' : 'text',
  };
}

export function createDiscordSource({ store, history, cfg = DEFAULT_DISCORD_SOURCE, log, now = () => new Date() }: {
  store: DiscordSourceStore; history: DiscordHistory; cfg?: DiscordSourceConfig; log: (o: object) => void; now?: () => Date;
}) {
  // Message Content intent 關著時 Discord 給的訊息是空的：不能把 cursor 往前移，否則打開 intent 後那段就讀不回來了。
  let intentCheckedAt = -Infinity;
  const contentOff = () => Object.assign(new Error('Message Content intent is off'), { code: 'DISCORD_CONTENT_INTENT_OFF' });
  return {
    async tick(): Promise<{ sources: number; saved: number; failed: number }> {
      const at = now();
      const due = await store.discordDue(at, 5);
      let saved = 0, failed = 0;
      if (due.length && at.getTime() - intentCheckedAt >= cfg.errorBackoffMs) {
        let ok = false;
        try { ok = await history.hasMessageContentIntent(); } catch { ok = false; }
        if (!ok) {
          for (const s of due) await store.deferDiscord(s.id, new Date(at.getTime() + cfg.errorBackoffMs));
          log({ ev: 'chat_inbox.discord_failed', sources: due.length, error: 'DISCORD_CONTENT_INTENT_OFF' });
          return { sources: due.length, saved: 0, failed: due.length };
        }
        intentCheckedAt = at.getTime();
      }
      for (const s of due) {
        try {
          // 打開的頻道必須還在綁定時的那個伺服器（防止頻道 id 被改到別的伺服器）。
          const info = await history.channel(s.channelId);
          if (info.guildId !== s.guildId) throw Object.assign(new Error('guild mismatch'), { code: 'DISCORD_GUILD_MISMATCH' });
          const floor = snowflakeAt(new Date(at.getTime() - cfg.lookbackMs));
          const after = s.cursor ? later(s.cursor, floor) : floor;
          const raw = await history.messagesAfter(s.channelId, after, { maxPages: cfg.maxPages });
          if (looksLikeContentIntentOff(raw)) { intentCheckedAt = -Infinity; throw contentOff(); }
          const cursor = raw.reduce((max, m) => later(max, String(m.id)), after);
          const messages = raw.map(toIncoming).filter((m): m is IncomingMessage => m !== null);
          // 一次讀滿上限代表還有，下一輪馬上接著讀。
          const full = raw.length >= cfg.maxPages * 100;
          const label = Array.from('#' + maskSensitive(info.name).text).slice(0, 80).join('');
          const n = await store.saveDiscord({
            sourceId: s.id, messages, cursor,
            nextFetchAt: new Date(at.getTime() + (full ? 0 : cfg.intervalMs)), label: label !== s.label ? label : undefined,
          });
          saved += n;
          if (n) log({ ev: 'chat_inbox.discord_saved', source: s.id, saved: n, read: raw.length });
        } catch (e: any) {
          failed++;
          await store.deferDiscord(s.id, new Date(at.getTime() + cfg.errorBackoffMs));
          log({ ev: 'chat_inbox.discord_failed', source: s.id, error: String(e?.code ?? e?.message ?? 'ERROR') });
        }
      }
      return { sources: due.length, saved, failed };
    },
  };
}
