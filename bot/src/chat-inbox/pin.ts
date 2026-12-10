// 📌 快速收錄：在 Discord 對一則訊息按右鍵 →「應用程式」→「放上白板」，那則訊息直接變成小組白板上的便利貼。
// 不經過 AI（不花每日額度），類型先標「待分類」，組員可以在收件匣「已上白板」改類型或撤銷。
// 暫定：
//   - 用訊息右鍵選單（message command），不用 📌 表情反應：有隱私的確認訊息，也不用多開 Gateway intent。
//   - 頻道要先用 /link-team 綁定小組；按的人要是該組組員（用 Discord 登入過 Web App）。頻道不用打開「讀進收件匣」。

import { NEED_DISCORD_LINK } from '../teams.ts';
import { escapeDiscord } from '../notify-format.ts';
import type { TeamStore } from '../store-teams.ts';
import type { PinStore } from './store-chat.ts';
import { toIncoming } from './discord-source.ts';
import { noteIdFor } from '../../../ops/chat-inbox/board-note.ts';
import type { DiscordMessage } from '../../../ops/memory-bridge/discord-history.ts';

// 訊息選單指令的名稱不能有表情符號。
export const PIN_COMMAND = '放上白板';

/** discord.js 的 Message（或 REST 的訊息物件）→ REST 形狀。 */
export function restShape(m: any): DiscordMessage {
  if (typeof m?.timestamp === 'string' && m.author) return m as DiscordMessage; // 已經是 REST 形狀
  return {
    id: String(m.id),
    type: Number(m.type ?? 0),
    content: String(m.content ?? ''),
    timestamp: new Date(m.createdTimestamp ?? m.createdAt ?? Date.now()).toISOString(),
    author: { id: String(m.author?.id ?? ''), username: m.author?.username, global_name: m.author?.globalName ?? null, bot: Boolean(m.author?.bot) },
    member: { nick: m.member?.nickname ?? null },
    mentions: [...(m.mentions?.users?.values?.() ?? [])].map((u: any) => ({
      id: String(u.id), username: u.username, global_name: u.globalName ?? null,
      member: { nick: m.mentions?.members?.get?.(u.id)?.nickname ?? null },
    })),
    attachments: [...(m.attachments?.values?.() ?? [])],
  };
}

// noteId 有值時帶 #item=<便利貼 id>，白板打開就移到那張。
const boardUrl = (webOrigin: string, teamId: string, noteId?: string) =>
  new URL(`/teams/${encodeURIComponent(teamId)}/board${noteId ? '#item=' + encodeURIComponent(noteId) : ''}`, webOrigin).href;
const inboxUrl = (webOrigin: string, teamId: string) => new URL(`/teams/${encodeURIComponent(teamId)}/inbox`, webOrigin).href;

export function createPinService({ chat, teams, webOrigin }: { chat: PinStore; teams: TeamStore; webOrigin: string }) {
  new URL(webOrigin);
  return {
    async pin({ guildId, channelId, userId, message }: { guildId: string | null; channelId: string | null; userId: string; message: unknown }) {
      if (!guildId || !channelId) return { content: '請在伺服器的頻道裡用，私訊沒辦法放上白板。' };
      const team = await teams.teamForChannel(guildId, channelId);
      if (!team) return { content: '這個頻道還沒綁定小組。請組長先在這裡用 `/link-team` 綁定，之後就能 📌 了。' };
      const account = await teams.accountByDiscord(userId);
      if (!account) return { content: NEED_DISCORD_LINK };
      const role = await teams.teamRole(team.id, account.accountId);
      if (!role) return { content: `你不是「${escapeDiscord(team.name)}」的組員，沒辦法放上這組的白板。` };
      const incoming = toIncoming(restShape(message));
      if (!incoming) return { content: '這則訊息沒辦法放上白板（只能收錄組員講的話，bot 和系統訊息不行）。' };
      const r = await chat.pinDiscord({ teamId: team.id, guildId, channelId, message: incoming, accountId: account.accountId });
      const onBoard = r.status === 'posted' || r.status === 'already';
      const links = { type: 1, components: [
        { type: 2, style: 5, label: '打開白板', url: boardUrl(webOrigin, team.id, onBoard ? noteIdFor(r.itemId) : undefined) },
        { type: 2, style: 5, label: '收件匣（改類型或撤銷）', url: inboxUrl(webOrigin, team.id) },
      ] };
      const name = escapeDiscord(team.name);
      if (r.status === 'already') return { content: `這則已經在「${name}」的白板上了。`, components: [links] };
      if (r.status === 'inbox') return { content: `「${name}」還沒開過白板，我先放在收件匣最上面。（叼過去了）`, components: [links] };
      return { content: `放上「${name}」的白板了，類型先標「待分類」。要改類型或撤銷，到收件匣的「已上白板」。（叼過去了）`, components: [links] };
    },
  };
}
export type PinService = ReturnType<typeof createPinService>;
