// MOCK for local preview only. The real Hub (Yui / Codex) owns groups, members and invites in
// PostgreSQL; this in-memory version only fixes the request/response shape the Web App expects.
// GUESS contract, to check against the Hub:
//   GET  /api/teams                      -> { teams: [{ id, name, role: 'owner'|'member', memberCount }] }
//   POST /api/teams { name }             -> 201 { team }            (the creator becomes owner of this team only)
//   GET  /api/teams/:id                  -> { team, members: [{ name, role }] }
//   GET  /api/teams/:id/invite           -> { code, url, expiresAt, maxUses, uses }   (owner only)
//   POST /api/teams/:id/invite/reset     -> same, old code stops working              (owner only)
//   GET  /api/invites/:code              -> { team: { id, name }, inviter, expiresAt, usesLeft, alreadyMember }
//   POST /api/invites/:code/accept       -> { teamId }              (explicit join; never automatic)
// Creating a team here does not touch Agent Mail.
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

const DAY = 86_400_000;
const code = () => {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return [...randomBytes(8)].map((b) => abc[b % abc.length]).join('').replace(/^(.{4})/, '$1-');
};

export function createMockTeams({ origin, now = () => Date.now() }) {
  const teams = new Map();
  const invites = new Map();
  const newInvite = (teamId, fixed) => {
    for (const [c, inv] of invites) if (inv.teamId === teamId) invites.delete(c);
    const c = fixed ?? code();
    invites.set(c, { teamId, expiresAt: now() + 7 * DAY, maxUses: 10, uses: 0 });
    return c;
  };
  const add = (id, name, members) => { teams.set(id, { id, name, members }); };
  // Seed: one team the demo user leads, one they can join with PAW-7K2Q.
  add('team-1', '福利導航小組', [{ name: '示範使用者', role: 'owner' }, { name: 'Marty Lu', role: 'member' }, { name: '陳奕璇', role: 'member' }]);
  add('team-2', '期末報告組', [{ name: '小明', role: 'owner' }, { name: '阿哲', role: 'member' }]);
  newInvite('team-1');
  newInvite('team-2', 'PAW-7K2Q');

  const role = (team, user) => team.members.find((m) => m.name === user)?.role ?? null;
  const inviteOf = (teamId) => [...invites].find(([, v]) => v.teamId === teamId);
  const inviteView = ([c, v]) => ({ code: c, url: `${origin}/join/${c}`, expiresAt: new Date(v.expiresAt).toISOString(), maxUses: v.maxUses, uses: v.uses });

  /** Returns [status, body]. */
  return function handle(method, path, body, user) {
    let m;
    if (path === '/api/teams' && method === 'GET')
      return [200, { teams: [...teams.values()].filter((t) => role(t, user)).map((t) => ({ id: t.id, name: t.name, role: role(t, user), memberCount: t.members.length })) }];
    if (path === '/api/teams' && method === 'POST') {
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (!name || [...name].length > 40) return [400, { error: '小組名稱要 1 到 40 個字' }];
      const id = `team-${[...randomBytes(3)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
      add(id, name, [{ name: user, role: 'owner' }]);
      newInvite(id);
      return [201, { team: { id, name, role: 'owner', memberCount: 1 } }];
    }
    if ((m = path.match(/^\/api\/teams\/([\w-]{1,80})(\/invite(?:\/reset)?)?$/))) {
      const team = teams.get(m[1]);
      const r = team && role(team, user);
      if (!r) return [404, { error: '找不到這個小組，或你還不是組員' }];
      if (!m[2] && method === 'GET') return [200, { team: { id: team.id, name: team.name, role: r, memberCount: team.members.length }, members: team.members }];
      if (r !== 'owner') return [403, { error: '只有組長能管理邀請' }];
      if (m[2] === '/invite' && method === 'GET') return [200, inviteView(inviteOf(team.id))];
      if (m[2] === '/invite/reset' && method === 'POST') { const c = newInvite(team.id); return [200, inviteView([c, invites.get(c)])]; }
    }
    if ((m = path.match(/^\/api\/invites\/([A-Z0-9-]{4,32})(\/accept)?$/))) {
      const inv = invites.get(m[1]);
      if (!inv || inv.expiresAt <= now() || inv.uses >= inv.maxUses) return [410, { error: '這個邀請已經失效，請跟組長要新的連結' }];
      const team = teams.get(inv.teamId);
      const already = Boolean(role(team, user));
      if (!m[2] && method === 'GET')
        return [200, { team: { id: team.id, name: team.name }, inviter: team.members.find((x) => x.role === 'owner')?.name ?? '組長', expiresAt: new Date(inv.expiresAt).toISOString(), usesLeft: inv.maxUses - inv.uses, alreadyMember: already }];
      if (m[2] && method === 'POST') {
        if (!already) { team.members.push({ name: user, role: 'member' }); inv.uses += 1; }
        return [200, { teamId: team.id }];
      }
    }
    return [404, { error: '找不到此頁面' }];
  };
}
