// Self-serve teams, invite links and joining (Yui 2026-12-08):
// - any signed-in person can create a team and becomes its owner (lead) of that team only;
// - an admin (Yui, web_accounts.is_admin) can manage every team;
// - others join with the team's invite link or black-cat QR: sign in, then press "join" themselves;
// - creating a team never creates an Agent Mail project.
//
// Contract (the Web App's ui/api.ts calls these):
//   GET  /api/teams                         -> { teams: [{ id, name, role, memberCount, repo }] }   (?all=1: admin sees every team)
//   POST /api/teams { name }                -> 201 { team }
//   GET  /api/teams/:id                     -> { team, members: [{ id, name, role, me }] }
//   GET  /api/teams/:id/invite              -> { code, url, expiresAt, maxUses, uses }               (lead/admin)
//   POST /api/teams/:id/invite/reset        -> same; the old code stops working                       (lead/admin)
//   POST /api/teams/:id/repo { repo }       -> { team }   repo = "owner/name" or "" to unlink          (lead/admin)
//   POST /api/teams/:id/members/:mid/remove -> { ok }     not the lead; a member may remove themself (leave)
//   POST /api/teams/:id/owner { memberId }  -> { team }   hand the lead role to another member        (lead/admin)
//   GET  /api/invites/:code                 -> { team: { id, name }, inviter, expiresAt, usesLeft, alreadyMember }
//   POST /api/invites/:code/accept          -> { teamId }
// Web Crypto, so the same module also runs in the static preview (ui/preview.tsx).
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

const DAY = 86_400_000;
export const INVITE_DAYS = 7; // TENTATIVE defaults from the onboarding spec: 7 days, 10 joins.
export const INVITE_MAX_USES = 10;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const newInviteCode = (bytes = randomBytes) => [...bytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join('').replace(/^(.{4})/, '$1-');
export const newTeamId = (bytes = randomBytes) => `team-${[...bytes(4)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/**
 * account: { id, name, isAdmin }. Returns [status, body].
 * checkRepo(repo) -> Promise<{ private: boolean } | null>: what Hub's GitHub token sees (null = can't read it).
 * Hub's token may read private repos of other teams, so only an admin may link a private repo; the team then
 * carries repoPrivateOk and the Git board refuses private data for any team without it.
 */
export function createTeamsApi({ store, origin, now = () => Date.now(), bytes = randomBytes, checkRepo = null }) {
  const inviteView = (inv) => ({ code: inv.code, url: `${origin}/join/${inv.code}`, expiresAt: new Date(inv.expiresAt).toISOString(), maxUses: inv.maxUses, uses: inv.uses });
  const freshInvite = () => ({ code: newInviteCode(bytes), expiresAt: now() + INVITE_DAYS * DAY, maxUses: INVITE_MAX_USES });
  const live = (inv) => inv && !inv.revoked && inv.expiresAt > now() && inv.uses < inv.maxUses;
  const summary = async (team, role) => ({ id: team.id, name: team.name, role, memberCount: (await store.members(team.id)).length, repo: team.repo ?? null });
  // (role is the effective role: 'owner', 'admin' or 'member')

  return async function handle(method, path, body, account) {
    let m;
    if (path === '/api/teams' && method === 'GET') {
      const list = await store.teamsOf(account.id, account.isAdmin && body?.all === true);
      return [200, { teams: account.isAdmin ? list.map((t) => (t.role === 'owner' ? t : { ...t, role: 'admin' })) : list }];
    }
    if (path === '/api/teams' && method === 'POST') {
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (!name || [...name].length > 40) return [400, { error: '小組名稱要 1 到 40 個字' }];
      const team = await store.createTeam({ id: newTeamId(bytes), name, accountId: account.id, invite: freshInvite() });
      return [201, { team: await summary(team, 'owner') }];
    }
    if ((m = path.match(/^\/api\/teams\/(team-[a-z0-9]{6,12})(\/.*)?$/))) {
      const team = await store.team(m[1]);
      const own = team && (await store.role(team.id, account.id));
      // Admins act as lead everywhere, also in teams they joined as a plain member;
      // to everyone else a team they're not in does not exist.
      const role = team && (own === 'owner' ? 'owner' : account.isAdmin ? 'admin' : own);
      if (!role) return [404, { error: '找不到這個小組，或你還不是組員' }];
      const rest = m[2] ?? '';
      const lead = role === 'owner' || role === 'admin';
      if (rest === '' && method === 'GET') {
        const members = await store.members(team.id);
        return [200, { team: { ...(await summary(team, role)), ...(role === 'admin' && !own ? { admin: true } : {}) }, members: members.map((x) => ({ id: x.accountId, name: x.name, role: x.role, me: x.accountId === account.id })) }];
      }
      let r;
      if ((r = rest.match(/^\/members\/([0-9a-f-]{36})\/remove$/)) && method === 'POST') {
        const target = (await store.members(team.id)).find((x) => x.accountId === r[1]);
        if (!target) return [404, { error: '這個人不在小組裡' }];
        if (!lead && target.accountId !== account.id) return [403, { error: '只有組長能移除組員' }];
        if (target.role === 'owner') return [409, { error: '組長要先把組長交給別人，才能離開或被移除' }];
        await store.removeMember(team.id, target.accountId, now());
        return [200, { ok: true }];
      }
      if (!lead) return [403, { error: '只有組長能管理小組' }];
      if (rest === '/invite' && method === 'GET') {
        let inv = await store.liveInvite(team.id);
        if (!live(inv)) inv = await store.resetInvite(team.id, account.id, freshInvite());
        return [200, inviteView(inv)];
      }
      if (rest === '/invite/reset' && method === 'POST') return [200, inviteView(await store.resetInvite(team.id, account.id, freshInvite()))];
      if (rest === '/repo' && method === 'POST') {
        const repo = typeof body?.repo === 'string' ? body.repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '') : null;
        if (repo === null || (repo !== '' && !REPO.test(repo))) return [400, { error: '請填 GitHub 專案，例如 owner/name' }];
        let privateOk = false;
        if (repo && checkRepo) {
          const seen = await checkRepo(repo);
          if (!seen) return [422, { error: 'Hub 讀不到這個 GitHub 專案。請確認網址，公開專案直接貼上就好。' }];
          if (seen.private && !account.isAdmin) return [403, { error: '這是私人專案，要請 Yui 幫你連上（為了不讓別組看到）。' }];
          privateOk = seen.private;
        }
        const updated = await store.setRepo(team.id, repo || null, privateOk);
        return [200, { team: await summary(updated, role) }];
      }
      if (rest === '/owner' && method === 'POST') {
        const to = typeof body?.memberId === 'string' ? body.memberId : '';
        const target = (await store.members(team.id)).find((x) => x.accountId === to);
        if (!target) return [404, { error: '這個人不在小組裡' }];
        if (target.role !== 'owner') await store.transferOwner(team.id, target.accountId);
        const now = await store.role(team.id, account.id);
        return [200, { team: await summary(await store.team(team.id), account.isAdmin && now !== 'owner' ? 'admin' : now ?? 'member') }];
      }
      return [404, { error: '找不到此頁面' }];
    }
    if ((m = path.match(/^\/api\/invites\/([A-Z0-9]{4}-[A-Z0-9]{4})(\/accept)?$/))) {
      const inv = await store.invite(m[1]);
      // Someone already in the team who opens the link again (another tab, an old message) just goes to the team.
      if (inv && m[2] && method === 'POST' && (await store.role(inv.teamId, account.id))) return [200, { teamId: inv.teamId }];
      if (!live(inv)) return [410, { error: '這個邀請已經失效，請跟組長要新的連結' }];
      const team = await store.team(inv.teamId);
      const already = Boolean(await store.role(team.id, account.id));
      if (!m[2] && method === 'GET') {
        const owner = (await store.members(team.id)).find((x) => x.role === 'owner');
        return [200, { team: { id: team.id, name: team.name }, inviter: owner?.name ?? '組長', expiresAt: new Date(inv.expiresAt).toISOString(), usesLeft: inv.maxUses - inv.uses, alreadyMember: already }];
      }
      if (m[2] && method === 'POST') {
        if (already) return [200, { teamId: team.id }];
        const ok = await store.accept(inv.code, account.id, now());
        return ok ? [200, { teamId: team.id }] : [410, { error: '這個邀請剛好用完或過期了，請跟組長要新的連結' }];
      }
    }
    return [404, { error: '找不到此頁面' }];
  };
}

/** In-memory store: tests and the local demo. Same behaviour as the PostgreSQL one. */
export function createMemoryStore() {
  const accounts = new Map(), teams = new Map(), members = [], invites = new Map();
  const active = (teamId) => members.filter((x) => x.teamId === teamId && x.status === 'active');
  return {
    addAccount(a) { accounts.set(a.id, a); },
    async teamsOf(accountId, all) {
      const mine = [...teams.values()].filter((t) => all || active(t.id).some((x) => x.accountId === accountId));
      return mine.map((t) => ({ id: t.id, name: t.name, role: active(t.id).find((x) => x.accountId === accountId)?.role ?? 'admin', memberCount: active(t.id).length, repo: t.repo ?? null }));
    },
    async createTeam({ id, name, accountId, invite }) {
      const t = { id, name, repo: null, createdBy: accountId };
      teams.set(id, t);
      members.push({ teamId: id, accountId, role: 'owner', status: 'active' });
      invites.set(invite.code, { ...invite, teamId: id, uses: 0, revoked: false });
      return t;
    },
    async team(id) { return teams.get(id) ?? null; },
    async members(teamId) { return active(teamId).map((x) => ({ accountId: x.accountId, name: accounts.get(x.accountId)?.name ?? '組員', role: x.role })); },
    async role(teamId, accountId) { return active(teamId).find((x) => x.accountId === accountId)?.role ?? null; },
    async liveInvite(teamId) { return [...invites.values()].find((i) => i.teamId === teamId && !i.revoked) ?? null; },
    async resetInvite(teamId, by, invite) {
      for (const i of invites.values()) if (i.teamId === teamId) i.revoked = true;
      const inv = { ...invite, teamId, uses: 0, revoked: false };
      invites.set(invite.code, inv);
      return inv;
    },
    async invite(code) { return invites.get(code) ?? null; },
    async accept(code, accountId, at) {
      const inv = invites.get(code);
      if (!inv || inv.revoked || inv.expiresAt <= at || inv.uses >= inv.maxUses) return false;
      const old = members.find((x) => x.teamId === inv.teamId && x.accountId === accountId);
      if (old?.status === 'active') return true; // already in: no seat used, role kept
      inv.uses += 1;
      if (old) { old.status = 'active'; old.role = 'member'; } else members.push({ teamId: inv.teamId, accountId, role: 'member', status: 'active' });
      return true;
    },
    async removeMember(teamId, accountId) { const x = active(teamId).find((y) => y.accountId === accountId); if (x) x.status = 'removed'; },
    async transferOwner(teamId, accountId) { for (const x of active(teamId)) x.role = x.accountId === accountId ? 'owner' : 'member'; },
    async setRepo(teamId, repo, privateOk = false) { const t = teams.get(teamId); t.repo = repo; t.repoPrivateOk = Boolean(repo && privateOk); return t; },
  };
}

/** PostgreSQL store (Supabase). Tables: supabase/migrations/20261210000000_web_accounts_teams.sql. */
export function createPgStore(pool) {
  const one = async (sql, args) => (await pool.query(sql, args)).rows[0] ?? null;
  const tx = async (fn) => {
    const c = await pool.connect();
    try { await c.query('begin'); const r = await fn(c); await c.query('commit'); return r; } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
  };
  const inviteRow = (r) => r && { code: r.code, teamId: r.team_id, expiresAt: new Date(r.expires_at).getTime(), maxUses: r.max_uses, uses: r.uses, revoked: r.revoked_at !== null };
  const teamRow = (r) => r && { id: r.id, name: r.name, repo: r.repo, repoPrivateOk: r.repo_private_ok, createdBy: r.created_by };
  return {
    async teamsOf(accountId, all) {
      const r = await pool.query(
        `select t.id, t.name, t.repo, coalesce(me.role, 'admin') as role,
                (select count(*)::int from public.team_members x where x.team_id = t.id and x.status = 'active') as member_count
           from public.teams t
           left join public.team_members me on me.team_id = t.id and me.account_id = $1 and me.status = 'active'
          where $2 or me.account_id is not null
          order by t.created_at`, [accountId, Boolean(all)]);
      return r.rows.map((x) => ({ id: x.id, name: x.name, role: x.role, memberCount: x.member_count, repo: x.repo }));
    },
    async createTeam({ id, name, accountId, invite }) {
      return tx(async (c) => {
        const t = (await c.query(`insert into public.teams (id, name, created_by) values ($1, $2, $3) returning *`, [id, name, accountId])).rows[0];
        await c.query(`insert into public.team_members (team_id, account_id, role) values ($1, $2, 'owner')`, [id, accountId]);
        await c.query(`insert into public.team_invites (code, team_id, created_by, expires_at, max_uses) values ($1, $2, $3, $4, $5)`, [invite.code, id, accountId, new Date(invite.expiresAt), invite.maxUses]);
        return teamRow(t);
      });
    },
    async team(id) { return teamRow(await one(`select * from public.teams where id = $1`, [id])); },
    async members(teamId) {
      const r = await pool.query(
        `select m.account_id, a.display_name, m.role from public.team_members m join public.web_accounts a on a.id = m.account_id
          where m.team_id = $1 and m.status = 'active' order by (m.role = 'owner') desc, m.joined_at`, [teamId]);
      return r.rows.map((x) => ({ accountId: x.account_id, name: x.display_name, role: x.role }));
    },
    async role(teamId, accountId) { return (await one(`select role from public.team_members where team_id = $1 and account_id = $2 and status = 'active'`, [teamId, accountId]))?.role ?? null; },
    async liveInvite(teamId) { return inviteRow(await one(`select * from public.team_invites where team_id = $1 and revoked_at is null`, [teamId])); },
    async resetInvite(teamId, by, invite) {
      return tx(async (c) => {
        await c.query(`update public.team_invites set revoked_at = now() where team_id = $1 and revoked_at is null`, [teamId]);
        return inviteRow((await c.query(`insert into public.team_invites (code, team_id, created_by, expires_at, max_uses) values ($1, $2, $3, $4, $5) returning *`, [invite.code, teamId, by, new Date(invite.expiresAt), invite.maxUses])).rows[0]);
      });
    },
    async invite(code) { return inviteRow(await one(`select * from public.team_invites where code = $1`, [code])); },
    async accept(code, accountId, at) {
      return tx(async (c) => {
        // Lock the invite first: joins through one link run one at a time, so the last seat can't be taken twice
        // and a second click by someone already in (another tab) sees their membership and uses no seat.
        const inv = (await c.query(
          `select team_id from public.team_invites
            where code = $1 and revoked_at is null and expires_at > $2 and uses < max_uses for update`, [code, new Date(at)])).rows[0];
        if (!inv) return false;
        const old = (await c.query(`select status from public.team_members where team_id = $1 and account_id = $2 for update`, [inv.team_id, accountId])).rows[0];
        if (old?.status === 'active') return true;
        await c.query(`update public.team_invites set uses = uses + 1 where code = $1`, [code]);
        await c.query(
          `insert into public.team_members (team_id, account_id, role) values ($1, $2, 'member')
           on conflict (team_id, account_id) do update set status = 'active', removed_at = null, role = 'member', joined_at = now()`, [inv.team_id, accountId]);
        return true;
      });
    },
    async removeMember(teamId, accountId) {
      await pool.query(`update public.team_members set status = 'removed', removed_at = now() where team_id = $1 and account_id = $2 and status = 'active' and role <> 'owner'`, [teamId, accountId]);
    },
    async transferOwner(teamId, accountId) {
      await tx(async (c) => {
        await c.query(`update public.team_members set role = 'member' where team_id = $1 and role = 'owner' and status = 'active'`, [teamId]);
        const r = await c.query(`update public.team_members set role = 'owner' where team_id = $1 and account_id = $2 and status = 'active'`, [teamId, accountId]);
        if (r.rowCount !== 1) throw new Error('new owner is not an active member');
      });
    },
    async setRepo(teamId, repo, privateOk = false) { return teamRow(await one(`update public.teams set repo = $2, repo_private_ok = $3 where id = $1 returning *`, [teamId, repo, Boolean(repo && privateOk)])); },
  };
}

/** Local demo / preview only: one team the demo user leads, one they can join with PAWS-7K2Q. */
export async function seedDemoTeams(store, me, now = Date.now()) {
  const people = [[me.id, me.name], ['00000000-0000-4000-8000-000000000001', 'Marty Lu'], ['00000000-0000-4000-8000-000000000002', '陳奕璇'], ['00000000-0000-4000-8000-000000000003', '小明'], ['00000000-0000-4000-8000-000000000004', '阿哲']];
  for (const [id, name] of people) store.addAccount({ id, name });
  const week = now + 7 * DAY;
  await store.createTeam({ id: 'team-demo01', name: '福利導航小組', accountId: me.id, invite: { code: 'WELF-3N8X', expiresAt: week, maxUses: 10 } });
  await store.setRepo('team-demo01', 'example/welfare-nav');
  for (const id of [people[1][0], people[2][0]]) await store.accept('WELF-3N8X', id, now);
  await store.createTeam({ id: 'team-demo02', name: '期末報告組', accountId: people[3][0], invite: { code: 'PAWS-7K2Q', expiresAt: week, maxUses: 10 } });
  await store.accept('PAWS-7K2Q', people[4][0], now);
}
