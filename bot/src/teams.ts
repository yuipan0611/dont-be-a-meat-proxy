// teams.ts — Discord side of self-serve teams: /link-team, /unlink-team, and which board /board opens.
// Replies are in yui貓's plain voice (persona v0.3). Only a team's owner may link or unlink a channel.
// People are known by their Discord sign-in to the Web App (Pawprint accounts).

import type { DiscordPayload } from './notify-format.ts';
import { escapeDiscord } from './notify-format.ts';
import { TEAM_ID, type TeamRef, type TeamStore } from './store-teams.ts';

export const NEED_DISCORD_LINK = '我還不認得你的 Discord 帳號。請到 Web App 的「我的小組」頁，在「登入方式」按「連結 Discord」，再回來試試。';
const MAX_BUTTONS = 5; // one action row

/** Accepts the bare team id, or a team page URL/path: only the segment right after `/teams/` counts, never a UUID elsewhere (host, query). */
export function teamIdFrom(input: unknown): string | null {
  const text = String(input ?? '').trim();
  if (TEAM_ID.test(text)) return text.toLowerCase();
  let path = text;
  try { path = new URL(text).pathname; } catch { /* not an absolute URL: treat as a path like /teams/<id>/board */ }
  const found = /(?:^|\/)teams\/([^/?#\s]+)/i.exec(path)?.[1];
  return found && TEAM_ID.test(found) ? found.toLowerCase() : null;
}

export function teamBoardUrl(webOrigin: string, teamId: string): string {
  return new URL(`/teams/${encodeURIComponent(teamId)}/board`, webOrigin).href;
}

function buttons(webOrigin: string, teams: TeamRef[]): NonNullable<DiscordPayload['components']> {
  return [{
    type: 1,
    components: teams.slice(0, MAX_BUTTONS).map((t) => ({
      type: 2, style: 5, label: `打開「${t.name}」`.slice(0, 80), url: teamBoardUrl(webOrigin, t.id),
    })),
  }];
}

export function createTeamsService({ store, webOrigin }: { store: TeamStore; webOrigin: string }) {
  new URL(webOrigin); // fail fast on a bad origin

  /** Board reply for this channel / person, or null when no team applies (caller falls back). */
  async function board({ guildId, channelId, userId }: { guildId: string | null; channelId: string | null; userId: string }): Promise<DiscordPayload | null> {
    if (guildId && channelId) {
      const team = await store.teamForChannel(guildId, channelId);
      if (team) {
        return { content: `這個頻道是「${escapeDiscord(team.name)}」的，白板在這裡。（把連結叼給你）`, components: buttons(webOrigin, [team]) };
      }
    }
    const mine = await store.teamsForDiscordUser(userId);
    if (!mine.length) return null;
    if (mine.length === 1) {
      return { content: `「${escapeDiscord(mine[0].name)}」的白板在這裡，點下面的按鈕就能打開。（把連結叼給你）`, components: buttons(webOrigin, mine) };
    }
    const more = mine.length > MAX_BUTTONS ? `（還有 ${mine.length - MAX_BUTTONS} 個小組，請到 Web App 的小組列表看）` : '';
    return { content: `你在 ${mine.length} 個小組裡，要開哪一個？${more}`, components: buttons(webOrigin, mine) };
  }

  async function canManage(userId: string, teamId: string) {
    const account = await store.accountByDiscord(userId);
    if (!account) return { ok: false as const, text: NEED_DISCORD_LINK };
    if (account.isAdmin) return { ok: true as const, account };
    const role = await store.teamRole(teamId, account.accountId);
    if (role === 'owner') return { ok: true as const, account };
    return { ok: false as const, text: '只有這個小組的組長能綁定或解除頻道。可以請組長來按喔。' };
  }

  async function link({ guildId, channelId, userId, teamId }: { guildId: string | null; channelId: string | null; userId: string; teamId: string }): Promise<string> {
    if (!guildId || !channelId) return '請在伺服器的頻道裡使用這個指令，私訊裡沒辦法綁定。';
    const id = teamIdFrom(teamId);
    if (!id) return '小組代號的格式不對。直接貼 Web App 小組頁的整個網址就可以，或貼網址裡 `/teams/` 後面那一串（像 `1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed`）。';
    const team = await store.getTeam(id);
    if (!team) return '找不到這個小組，請確認代號有沒有打錯。';
    const current = await store.teamForChannel(guildId, channelId);
    if (current?.id === id) return `這個頻道本來就是「${escapeDiscord(team.name)}」的，不用再綁一次。`;
    const who = await canManage(userId, id);
    if (!who.ok) return who.text;
    // Taking a channel away from another team needs the same right as unlinking it from that team.
    if (current) {
      const old = await canManage(userId, current.id);
      if (!old.ok) return `這個頻道已經綁給「${escapeDiscord(current.name)}」了。要改綁的話，請先請那組的組長用 \`/unlink-team\` 解除。`;
    }
    const ok = await store.linkChannel({ teamId: id, guildId, channelId, accountId: who.account.accountId, expectedTeamId: current?.id ?? null });
    if (!ok) return '剛剛有人同時改了這個頻道的綁定，請再試一次。';
    const moved = current ? `（原本綁的「${escapeDiscord(current.name)}」已經換掉了）` : '';
    return `好了！這個頻道現在是「${escapeDiscord(team.name)}」的${moved}。大家在這裡用 \`/board\` 就會打開這組的白板。（尾巴豎起來）`;
  }

  async function unlink({ guildId, channelId, userId }: { guildId: string | null; channelId: string | null; userId: string }): Promise<string> {
    if (!guildId || !channelId) return '請在伺服器的頻道裡使用這個指令。';
    const team = await store.teamForChannel(guildId, channelId);
    if (!team) return '這個頻道還沒有綁定任何小組。';
    const who = await canManage(userId, team.id);
    if (!who.ok) return who.text;
    if (!(await store.unlinkChannel({ guildId, channelId, teamId: team.id }))) return '剛剛有人同時改了這個頻道的綁定，請再試一次。';
    return `已經把這個頻道和「${escapeDiscord(team.name)}」解除綁定了。`;
  }

  return { board, link, unlink };
}

export type TeamsService = ReturnType<typeof createTeamsService>;
