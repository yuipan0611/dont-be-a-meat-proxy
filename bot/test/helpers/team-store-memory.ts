// In-memory TeamStore with the same rules as store-teams.ts (for router/teams tests).
export function createMemoryTeamStore({ accounts = [], identities = [], teams = [], members = [], links = [] } = {}) {
  const db = { accounts: [...accounts], identities: [...identities], teams: [...teams], members: [...members], links: [...links] };
  const teamRef = (id) => { const t = db.teams.find((x) => x.id === id); return t ? { id: t.id, name: t.name } : null; };
  const accountIdOf = (discord) => db.identities.find((i) => i.provider === 'discord' && i.subject === discord)?.account_id ?? null;
  return {
    db,
    async accountByDiscord(discord) {
      const id = accountIdOf(discord);
      const a = id && db.accounts.find((x) => x.id === id);
      return a ? { accountId: a.id, displayName: a.display_name, isAdmin: a.is_admin === true } : null;
    },
    async teamRole(teamId, accountId) {
      return db.members.find((m) => m.team_id === teamId && m.account_id === accountId && (m.status ?? 'active') === 'active')?.role ?? null;
    },
    async getTeam(teamId) { return teamRef(teamId); },
    async teamForChannel(guildId, channelId) {
      const l = db.links.find((x) => x.guild_id === guildId && x.channel_id === channelId);
      return l ? teamRef(l.team_id) : null;
    },
    async teamsForDiscordUser(discord) {
      const id = accountIdOf(discord);
      return db.members.filter((m) => m.account_id === id && (m.status ?? 'active') === 'active').map((m) => teamRef(m.team_id))
        .filter(Boolean).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    },
    async linkChannel({ teamId, guildId, channelId, accountId, expectedTeamId }) {
      const l = db.links.find((x) => x.guild_id === guildId && x.channel_id === channelId);
      if ((l?.team_id ?? null) !== expectedTeamId) return false;
      if (l) Object.assign(l, { team_id: teamId, linked_by: accountId });
      else db.links.push({ team_id: teamId, guild_id: guildId, channel_id: channelId, linked_by: accountId });
      return true;
    },
    async unlinkChannel({ guildId, channelId, teamId }) {
      const i = db.links.findIndex((x) => x.guild_id === guildId && x.channel_id === channelId && x.team_id === teamId);
      if (i < 0) return false;
      db.links.splice(i, 1);
      return true;
    },
  };
}
