// store-teams.ts — the bot's view of Pawprint self-serve teams (pawprint_team.accounts / teams / members)
// and the Discord channel links (team_discord_links). Separate from store-pg.ts, which is bound to one
// Agent Mail group; teams are not group-scoped. A person is found by their Discord sign-in
// (pawprint_team.accounts provider = 'discord', or a Discord sign-in linked to another account in
// pawprint_team.identities, e.g. a lead who created the team with Google and linked Discord on /teams).
// Someone who never signed in to the Web App with Discord, or linked it, is unknown.
// No Web App admin role exists in pawprint_team yet: isAdmin is always false (provisional).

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
  /** Events from the last day, made after a channel in this guild was linked, not yet posted there. Oldest first. */
  pendingTeamEvents(limit: number, guildId: string): Promise<PendingTeamEvent[]>;
  /**
   * Records an attempt as 'unknown' before the post goes out (counts one attempt). If the bot or the database
   * fails after Discord took the message, the row stays 'unknown' and the event is never posted again.
   * Returns false when someone else already claimed it (or it is no longer retryable): then don't send.
   */
  claimTeamEvent(eventId: number, linkId: string): Promise<boolean>;
  /** Final result of the attempt claimed above. */
  markTeamEvent(eventId: number, linkId: string, outcome: TeamEventOutcome): Promise<void>;
}

// Pawprint teams only record joins and leaves today; owner_changed / repo_* stay for when the Web App gains them.
export type TeamEventKind = 'member_joined' | 'member_left' | 'owner_changed' | 'repo_linked' | 'repo_unlinked';
/** One team event still to be posted in one linked channel. */
export interface PendingTeamEvent {
  eventId: number; linkId: string; guildId: string; channelId: string;
  teamId: string; teamName: string; kind: TeamEventKind;
  actorName: string | null; repo: string | null; createdAt: Date; attempts: number;
}
export type TeamEventOutcome = { state: 'sent'; messageId: string } | { state: 'failed' | 'unknown'; error: string };
/** A failed post is tried again up to this many times; sent / unknown never again (a maybe-posted message is not repeated). */
export const TEAM_EVENT_MAX_ATTEMPTS = 3;

/** Pawprint team ids are UUIDs (the part after /teams/ in the Web App address). */
export const TEAM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SNOWFLAKE = /^[0-9]{5,25}$/;

export function createPgTeamStore({ pool }: { pool: pg.Pool }): TeamStore {
  const q = (text: string, values: unknown[] = []) => pool.query(text, values);
  return {
    async accountByDiscord(discordUserId) {
      if (!SNOWFLAKE.test(discordUserId)) return null;
      const r = await q(
        // A linked Discord sign-in (pawprint_team.identities) wins over a Discord-only account.
        `select a.id, a.display_name from pawprint_team.identities i join pawprint_team.accounts a on a.id = i.account_id
           where i.provider = 'discord' and i.subject = $1
         union all
         select a.id, a.display_name from pawprint_team.accounts a where a.provider = 'discord' and a.subject = $1
         limit 1`, [discordUserId]);
      const a = r.rows[0];
      return a ? { accountId: a.id, displayName: a.display_name, isAdmin: false } : null;
    },
    async teamRole(teamId, accountId) {
      const r = await q(`select role from pawprint_team.members where team_id = $1 and account_id = $2`, [teamId, accountId]);
      return r.rows[0]?.role ?? null;
    },
    async getTeam(teamId) {
      if (!TEAM_ID.test(teamId)) return null;
      const r = await q(`select id, name from pawprint_team.teams where id = $1`, [teamId.toLowerCase()]);
      return r.rows[0] ?? null;
    },
    async teamForChannel(guildId, channelId) {
      const r = await q(
        `select t.id, t.name from public.team_discord_links l join pawprint_team.teams t on t.id = l.team_id
          where l.guild_id = $1 and l.channel_id = $2`, [guildId, channelId]);
      return r.rows[0] ?? null;
    },
    async teamsForDiscordUser(discordUserId) {
      const r = await q(
        `select t.id, t.name from pawprint_team.members m
           join pawprint_team.teams t on t.id = m.team_id
          where m.account_id in (
            select account_id from pawprint_team.identities where provider = 'discord' and subject = $1
            union select id from pawprint_team.accounts where provider = 'discord' and subject = $1)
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
    async pendingTeamEvents(limit, guildId) {
      const r = await q(
        `select e.id as event_id, l.id as link_id, l.guild_id, l.channel_id, t.id as team_id, t.name as team_name,
                e.kind, a.display_name as actor_name, e.created_at, coalesce(d.attempts, 0) as attempts
           from public.team_events e
           join public.team_discord_links l on l.team_id = e.team_id and e.created_at >= l.linked_at
           join pawprint_team.teams t on t.id = e.team_id
           left join pawprint_team.accounts a on a.id = e.account_id
           left join public.team_event_deliveries d on d.event_id = e.id and d.link_id = l.id
          where l.guild_id = $3 and e.created_at > now() - interval '1 day'
            and (d.event_id is null or (d.state = 'failed' and d.attempts < $2))
          order by e.id, l.id
          limit $1`, [limit, TEAM_EVENT_MAX_ATTEMPTS, guildId]);
      return r.rows.map((x) => ({
        eventId: Number(x.event_id), linkId: x.link_id, guildId: x.guild_id, channelId: x.channel_id,
        teamId: x.team_id, teamName: x.team_name, kind: x.kind, actorName: x.actor_name ?? null,
        repo: null, createdAt: x.created_at, attempts: Number(x.attempts),
      }));
    },
    async claimTeamEvent(eventId, linkId) {
      // Only a new row or a retryable 'failed' one is taken, so two bots can't both send the same post.
      const r = await q(
        // The link is re-checked here: if /link-team moved the channel to another team (or re-linked it) after the
        // batch was read, the row no longer matches and nothing is claimed.
        `insert into public.team_event_deliveries (event_id, link_id, state)
         select e.id, l.id, 'unknown' from public.team_events e
           join public.team_discord_links l on l.id = $2 and l.team_id = e.team_id and e.created_at >= l.linked_at
          where e.id = $1
         on conflict (event_id, link_id) do update set state = 'unknown', attempts = team_event_deliveries.attempts + 1,
           last_error = null, updated_at = now()
           where team_event_deliveries.state = 'failed' and team_event_deliveries.attempts < $3`, [eventId, linkId, TEAM_EVENT_MAX_ATTEMPTS]);
      return r.rowCount === 1;
    },
    async markTeamEvent(eventId, linkId, outcome) {
      const ok = outcome.state === 'sent';
      await q(
        `update public.team_event_deliveries set state = $3, discord_message_id = coalesce($4, discord_message_id),
           last_error = $5, updated_at = now()
          where event_id = $1 and link_id = $2`,
        [eventId, linkId, outcome.state, ok ? outcome.messageId : null, ok ? null : String(outcome.error).slice(0, 300)]);
    },
  };
}
