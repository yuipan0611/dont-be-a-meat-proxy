// store-teams.ts — the bot's view of self-serve teams (web_accounts / teams / team_members) and the
// Discord channel links (team_discord_links). Separate from store-pg.ts, which is bound to one Agent
// Mail group; teams are not group-scoped. A person is found by their linked Discord identity
// (web_identities provider = 'discord'); someone who never linked Discord in the Web App is unknown.

import type pg from 'pg';

export interface TeamRef { id: string; name: string }
export interface DiscordAccount { accountId: string; displayName: string; isAdmin: boolean }
export type TeamRole = 'owner' | 'member';

export interface TeamStore {
  accountByDiscord(discordUserId: string): Promise<DiscordAccount | null>;
  /** Active role of an account in a team, or null. */
  teamRole(teamId: string, accountId: string): Promise<TeamRole | null>;
  getTeam(teamId: string): Promise<TeamRef | null>;
  teamForChannel(guildId: string, channelId: string): Promise<TeamRef | null>;
  /** Active teams of a Discord user, by name. */
  teamsForDiscordUser(discordUserId: string): Promise<TeamRef[]>;
  /**
   * Links the channel to teamId only if it is still linked to expectedTeamId (null = not linked), so a check made
   * against the current link can't be raced. Returns false when the link changed in between.
   */
  linkChannel(a: { teamId: string; guildId: string; channelId: string; accountId: string; expectedTeamId: string | null }): Promise<boolean>;
  /** Removes the link only if it still belongs to teamId. */
  unlinkChannel(a: { guildId: string; channelId: string; teamId: string }): Promise<boolean>;
}

export const TEAM_ID = /^team-[a-z0-9]{6,12}$/;
const SNOWFLAKE = /^[0-9]{5,25}$/;

export function createPgTeamStore({ pool }: { pool: pg.Pool }): TeamStore {
  const q = (text: string, values: unknown[] = []) => pool.query(text, values);
  return {
    async accountByDiscord(discordUserId) {
      if (!SNOWFLAKE.test(discordUserId)) return null;
      const r = await q(
        `select a.id, a.display_name, a.is_admin from public.web_identities i join public.web_accounts a on a.id = i.account_id
          where i.provider = 'discord' and i.subject = $1`, [discordUserId]);
      const a = r.rows[0];
      return a ? { accountId: a.id, displayName: a.display_name, isAdmin: a.is_admin === true } : null;
    },
    async teamRole(teamId, accountId) {
      const r = await q(`select role from public.team_members where team_id = $1 and account_id = $2 and status = 'active'`, [teamId, accountId]);
      return r.rows[0]?.role ?? null;
    },
    async getTeam(teamId) {
      if (!TEAM_ID.test(teamId)) return null;
      const r = await q(`select id, name from public.teams where id = $1`, [teamId]);
      return r.rows[0] ?? null;
    },
    async teamForChannel(guildId, channelId) {
      const r = await q(
        `select t.id, t.name from public.team_discord_links l join public.teams t on t.id = l.team_id
          where l.guild_id = $1 and l.channel_id = $2`, [guildId, channelId]);
      return r.rows[0] ?? null;
    },
    async teamsForDiscordUser(discordUserId) {
      const r = await q(
        `select t.id, t.name from public.web_identities i
           join public.team_members m on m.account_id = i.account_id and m.status = 'active'
           join public.teams t on t.id = m.team_id
          where i.provider = 'discord' and i.subject = $1
          order by t.name, t.id`, [discordUserId]);
      return r.rows;
    },
    async linkChannel({ teamId, guildId, channelId, accountId, expectedTeamId }) {
      // On conflict the row is only replaced while it still points at the team the caller was checked against;
      // with expectedTeamId null an existing row is never replaced (`team_id = null` is never true).
      const r = await q(
        `insert into public.team_discord_links (team_id, guild_id, channel_id, linked_by) values ($1, $2, $3, $4)
         on conflict (guild_id, channel_id) do update set team_id = excluded.team_id, linked_by = excluded.linked_by, linked_at = now()
           where public.team_discord_links.team_id = $5
         returning id`, [teamId, guildId, channelId, accountId, expectedTeamId]);
      return r.rowCount === 1;
    },
    async unlinkChannel({ guildId, channelId, teamId }) {
      const r = await q(`delete from public.team_discord_links where guild_id = $1 and channel_id = $2 and team_id = $3`, [guildId, channelId, teamId]);
      return r.rowCount === 1;
    },
  };
}
