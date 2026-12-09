// Runs the PostgreSQL stores against a real database with the Supabase migrations applied.
// Skipped unless HUB_TEST_PG_URL is set, e.g. postgres://postgres@127.0.0.1:54329/hub
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createPgAccounts, IdentityTakenError } from '../src/accounts.mjs';
import { createPgStore, createTeamsApi } from '../src/teams.mjs';

const url = process.env.HUB_TEST_PG_URL;
test('PostgreSQL: sign-in, teams, invites and the last seat', { skip: !url && 'set HUB_TEST_PG_URL to run' }, async (t) => {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  t.after(() => pool.end());
  const run = Math.random().toString(36).slice(2, 8);
  const accounts = createPgAccounts(pool, { adminEmails: ['admin@example.com'] });
  const ann = await accounts.signIn({ provider: 'google', subject: `ann-${run}`, name: 'Ann', email: 'ann@example.com', emailVerified: true });
  const ann2 = await accounts.signIn({ provider: 'discord', subject: `1${Date.now()}`, name: 'ann#1' }, ann.id);
  assert.equal(ann2.id, ann.id);
  assert.deepEqual(ann2.providers, ['discord', 'google']);
  await assert.rejects(accounts.signIn({ provider: 'google', subject: `other-${run}`, name: 'x' }, ann.id), IdentityTakenError, 'one Google account per person');
  const admin = await accounts.signIn({ provider: 'google', subject: `adm-${run}`, name: 'Yui', email: 'Admin@example.com', emailVerified: true });
  assert.equal(admin.isAdmin, true);

  const store = createPgStore(pool);
  const h = createTeamsApi({ store, origin: 'https://hub.example' });
  const [s, { team }] = await h('POST', '/api/teams', { name: '資料庫小組' }, ann);
  assert.equal(s, 201);
  const [, inv] = await h('GET', `/api/teams/${team.id}/invite`, null, ann);
  // One seat left, two people press "join" at once: exactly one gets in.
  await pool.query(`update public.team_invites set max_uses = 1 where code = $1`, [inv.code]);
  const people = await Promise.all([1, 2].map((n) => accounts.signIn({ provider: 'google', subject: `p${n}-${run}`, name: `P${n}` })));
  const results = await Promise.all(people.map((p) => h('POST', `/api/invites/${inv.code}/accept`, null, p)));
  assert.deepEqual(results.map((r) => r[0]).sort(), [200, 410]);
  const joined = people[results.findIndex((r) => r[0] === 200)];
  // The same person pressing join again (another tab) uses no seat, even on a full link.
  assert.equal((await h('POST', `/api/invites/${inv.code}/accept`, null, joined))[0], 200);
  await pool.query(`update public.team_invites set max_uses = 3 where code = $1`, [inv.code]);
  await Promise.all([1, 2, 3].map(() => store.accept(inv.code, joined.id, Date.now())));
  assert.equal((await store.invite(inv.code)).uses, 1);
  const [, detail] = await h('GET', `/api/teams/${team.id}`, null, ann);
  assert.deepEqual(detail.members.map((m) => m.role), ['owner', 'member']);
  assert.equal((await h('POST', `/api/teams/${team.id}/owner`, { memberId: joined.id }, ann))[1].team.role, 'member');
  assert.equal((await store.role(team.id, joined.id)), 'owner');
  assert.equal((await h('POST', `/api/teams/${team.id}/members/${ann.id}/remove`, null, ann))[0], 200);
  assert.deepEqual((await h('GET', '/api/teams', { all: true }, admin))[1].teams.find((x) => x.id === team.id)?.role, 'admin');
  const [, reset] = await h('POST', `/api/teams/${team.id}/invite/reset`, null, admin);
  assert.notEqual(reset.code, inv.code);
  assert.equal((await pool.query(`select count(*)::int as n from public.team_invites where team_id = $1 and revoked_at is null`, [team.id])).rows[0].n, 1);
});
