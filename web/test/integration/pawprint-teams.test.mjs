import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import { createApp } from '../../src/server.mjs';
import { createTeamStore } from '../../src/teams/store.mjs';

const image = process.env.PAWPRINT_TEST_PG_IMAGE || 'postgres:17';
const migration = new URL('../../../supabase/migrations/20261209000000_pawprint_teams.sql', import.meta.url);
const connectMigration = new URL('../../../supabase/migrations/20261209000100_pawprint_database_connect.sql', import.meta.url);
const origin = 'https://pawprint.example';
const goodCredentials = [41, 42, 43];
const fakeProvider = async (url, config) => {
  const path = new URL(url).pathname;
  if (path.endsWith('/access_token')) {
    const subject = Number(config.body.get('code'));
    return goodCredentials.includes(subject) ? Response.json({ access_token: 'test-' + subject }) : new Response('', { status: 400 });
  }
  if (path === '/user') {
    const id = Number(config.headers.Authorization.split('-').at(-1));
    if (goodCredentials.includes(id)) return Response.json({ id, login: 'Fixture' + id });
  }
  return new Response('', { status: 404 });
};

async function fixture(t) {
  const container = 'pawprint-teams-test-' + randomBytes(5).toString('hex');
  const password = randomBytes(18).toString('hex');
  const docker = (args, input) => execFileSync('docker', args, { encoding: 'utf8', input, timeout: 30_000 });
  docker(['run', '--detach', '--rm', '--name', container, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_PASSWORD=' + password, image]);
  let admin, appPool, legacy, app;
  t.after(async () => {
    try {
      if (app?.listening) await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
      await Promise.all([appPool?.end(), legacy?.end(), admin?.end()]);
    } finally {
      spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' });
    }
  });
  for (let attempt = 0; ; attempt++) {
    if (spawnSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1'], { stdio: 'ignore' }).status === 0) break;
    if (attempt === 40) throw Error('Fixture PostgreSQL did not start');
    await sleep(250);
  }
  const port = Number(docker(['port', container, '5432/tcp']).trim().split(':').at(-1));
  admin = new pg.Pool({ host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres' });
  await admin.query(`create role hub_web nologin;
    create role legacy_web login password '${password}';
    grant hub_web to legacy_web;
    revoke connect on database postgres from public;
    grant connect on database postgres to legacy_web;
    create table public.legacy_private(value text);
    grant select on public.legacy_private to hub_web;
    insert into public.legacy_private values ('legacy stays scoped');`);
  await admin.query(await readFile(migration, 'utf8'));
  await admin.query(await readFile(connectMigration, 'utf8'));
  await admin.query(`create role hub_pawprint_workbench login password '${password}';
    grant hub_pawprint_web to hub_pawprint_workbench;`);
  const poolFor = user => new pg.Pool({ host: '127.0.0.1', port, user, password, database: 'postgres' });
  appPool = poolFor('hub_pawprint_workbench');
  legacy = poolFor('legacy_web');
  app = createApp({
    groupId: 'group-a', origin, accounts: {}, map: {}, data: {}, teams: createTeamStore(appPool),
    providerConfig: { github: { clientId: 'fixture', clientSecret: 'fixture-only' } }, fetchImpl: fakeProvider,
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const root = 'http://127.0.0.1:' + app.address().port;
  const req = (path, config = {}) => fetch(root + path, { redirect: 'manual', ...config });
  async function login(subject, path = '/auth/team-login/github') {
    const first = await req(path);
    assert.equal(first.status, 302);
    const oauthCookie = first.headers.getSetCookie()[0].split(';')[0];
    const state = new URL(first.headers.get('location')).searchParams.get('state');
    const response = await req('/auth/callback/github?code=' + subject + '&state=' + state, { headers: { cookie: oauthCookie } });
    assert.equal(response.status, 302);
    const cookie = response.headers.getSetCookie().find(line => line.startsWith('pawprint_session='));
    assert.match(cookie, /; HttpOnly; SameSite=Lax; Max-Age=14400; Secure$/);
    return { cookie: cookie.split(';')[0], target: response.headers.get('location') };
  }
  const post = (path, session, fields = {}, customOrigin = origin) => req(path, {
    method: 'POST',
    headers: { cookie: session.cookie, origin: customOrigin }, body: new URLSearchParams(fields),
  });
  const json = (path, session, value, headers = {}) => req(path, {
    method: 'POST',
    headers: { cookie: session?.cookie ?? '', 'content-type': 'application/json', origin, ...headers },
    body: JSON.stringify(value),
  });
  async function newTeam(session, name) {
    const response = await post('/teams', session, { name, request: randomUUID() });
    assert.equal(response.status, 303);
    return response.headers.get('location');
  }
  return { admin, appPool, legacy, req, post, login, json, newTeam, root };
}

test('IAM uses PostgreSQL from OAuth through invite, agent identity, whiteboard writes and revocation', async t => {
  const f = await fixture(t);
  await assert.rejects(f.legacy.query('select * from pawprint_team.accounts'), error => error.code === '42501');
  await assert.rejects(f.appPool.query('select * from public.legacy_private'), error => error.code === '42501');
  await assert.rejects(f.appPool.query('select * from pawprint_team.accounts'), error => error.code === '42501');
  await assert.rejects(f.appPool.query('select pawprint_team.account_for($1)', ['x']), error => error.code === '42501');
  assert.match(await (await f.req('/')).text(), /href="\/teams"/);
  assert.equal((await f.req('/teams', { method: 'POST', headers: { origin } })).status, 401);

  const owner = await f.login(41);
  const group = await f.newTeam(owner, '<北側工作台>');
  const groupId = group.split('/').at(-1);
  const main = '/api' + group + '/git-boards/main';
  let page = await f.req(group, { headers: owner });
  assert.match(await page.text(), /&lt;北側工作台&gt;/);
  assert.equal((await f.req(main, { headers: owner })).status, 200);
  const created = await f.post(group + '/invites', owner);
  assert.equal(created.status, 200);
  const invitation = await created.text();
  const url = invitation.match(/id="pw-invite-url" value="([^"]+)"/)[1];
  const join = new URL(url).pathname;
  assert.match(invitation, /<svg[\s>]/);
  assert.match(join, /^\/j\/[A-Za-z0-9_-]{22}$/);
  if (process.env.PAWPRINT_QR_TEST_DIR) {
    await writeFile(process.env.PAWPRINT_QR_TEST_DIR + '/invite.svg', invitation.match(/<svg[\s\S]*?<\/svg>/)[0], { mode: 0o600 });
    await writeFile(process.env.PAWPRINT_QR_TEST_DIR + '/invite-url.txt', url, { mode: 0o600 });
  }
  const landing = await f.req(join);
  const joinHtml = await landing.text();
  const loginHref = joinHtml.match(/href="(\/auth\/team-login\/github\?join=[A-Za-z0-9_-]+)"/)[1];
  assert.doesNotMatch(joinHtml, /確認加入小組/);
  const member = await f.login(42, loginHref);
  assert.equal(member.target, join);
  assert.equal((await f.req(main, { headers: member })).status, 404, 'OAuth callback does not enroll a member');
  assert.equal((await f.post(join, member, {}, 'https://other.example')).status, 403);
  assert.match(await (await f.req(join, { headers: member })).text(), /確認加入小組/);
  const retries = await Promise.all([f.post(join, member), f.post(join, member)]);
  for (const retry of retries) assert.equal(retry.headers.get('location'), group + '?joined=1');
  assert.equal((await f.admin.query('select count(*)::int as n from pawprint_team.members where team_id=$1', [groupId])).rows[0].n, 2);
  assert.match(await (await f.req(group + '?joined=1', { headers: member })).text(), /替 Agent 取名字/);
  assert.equal((await f.req(group + '/board', { headers: member })).status, 200);
  assert.equal((await f.post(group + '/invites', member)).status, 403);

  const stranger = await f.login(43);
  const second = await f.newTeam(stranger, '另一組');
  assert.equal((await f.req('/api' + second + '/git-boards/main', { headers: owner })).status, 404);
  assert.equal((await f.req(main, { headers: stranger })).status, 404);
  const memberPage = await (await f.req(group, { headers: member })).text();
  assert.match(memberPage, /建立 Agent/);
  assert.doesNotMatch(memberPage, /建立邀請連結與 QR Code/);
  assert.equal((await f.post(group + '/agents', member, { name: 'HubBot' })).status, 400);
  const registered = await f.post(group + '/agents', member, { name: 'CalicoQA' });
  assert.equal(registered.status, 200);
  const token = (await registered.text()).match(/value="(paw_[A-Za-z0-9_-]{43})"/)[1];
  const credentials = { authorization: 'Bearer ' + token };
  assert.equal((await f.post(group + '/agents', owner, { name: 'calicoqa' })).status, 409);
  assert.equal((await f.post(second + '/agents', stranger, { name: 'CalicoQA' })).status, 200);
  assert.equal((await f.req('/api' + second + '/git-boards/main', { headers: credentials })).status, 401);
  assert.equal((await f.post(group + '/invites', { cookie: '' })).status, 401);
  assert.equal((await f.req(main, { headers: credentials })).status, 200);
  const note = { id: 'agent-handoff', type: 'note', text: '驗收完成' };
  const createdNote = await f.json(main + '/ops', null, {
    opId: randomUUID(), baseRevision: 0, kind: 'upsert', item: note,
  }, credentials);
  assert.equal(createdNote.status, 200);
  const response = await f.json(main + '/ops', null, {
    opId: randomUUID(), baseRevision: 1, kind: 'reply', id: note.id, body: '分支已驗證',
    authorName: 'Fixture41', authorId: 'pretend-owner',
  }, credentials);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.items[0].replies[0].authorName, 'Agent · CalicoQA');
  assert.match(result.items[0].replies[0].authorId, /^agent:/);
  assert.equal((await f.json(main + '/git/sync', member, {}, credentials)).status, 403);
  assert.equal((await f.json(main + '/git/sync', member, {}, {})).status, 403);
  const ownerRead = await f.req(main, { headers: owner });
  assert.equal((await ownerRead.json()).items[0].replies[0].authorName, 'Agent · CalicoQA');
  assert.equal((await f.json(main + '/ops', owner, {
    opId: randomUUID(), baseRevision: result.revision, kind: 'upsert', item: { ...note, id: 'owner-note' },
  })).status, 200);
  assert.equal((await f.json(main + '/ops', null, {
    opId: randomUUID(), baseRevision: result.revision + 1, kind: 'delete', id: 'owner-note', expectedVersion: 1,
  }, credentials)).status, 403);

  const settings = await (await f.req(group, { headers: owner })).text();
  const revokeAgent = settings.match(/action="(\/teams\/[^/]+\/agents\/[^/]+\/revoke)"/)[1];
  const revokeInvite = settings.match(/action="(\/teams\/[^/]+\/invites\/[^/]+\/revoke)"/)[1];
  assert.equal((await f.post(revokeAgent, stranger)).status, 404);
  assert.equal((await f.post(revokeAgent, owner)).status, 303);
  assert.equal((await f.req(main, { headers: credentials })).status, 401);
  assert.equal((await f.post(revokeInvite, member)).status, 403);
  assert.equal((await f.post(revokeInvite, owner)).status, 303);
  assert.equal((await f.req(join)).status, 404);
  assert.equal((await f.req(main, { headers: member })).status, 200);
  const secondAgent = await f.post(group + '/agents', member, { name: 'OrangeDev' });
  assert.equal(secondAgent.status, 200);
  const secondToken = (await secondAgent.text()).match(/value="(paw_[A-Za-z0-9_-]{43})"/)[1];
  const remove = settings.match(/action="(\/teams\/[^/]+\/members\/[^/]+\/revoke)"/)[1];
  const beforeRemove = await (await f.post(group + '/invites', owner)).text();
  const beforeJoin = new URL(beforeRemove.match(/id="pw-invite-url" value="([^"]+)"/)[1]).pathname;
  assert.equal((await f.post(remove, member)).status, 403);
  assert.equal((await f.post(remove, owner)).status, 303);
  assert.equal((await f.req(main, { headers: { authorization: 'Bearer ' + secondToken } })).status, 401);
  assert.equal((await f.req(main, { headers: member })).status, 404);
  assert.equal((await f.post(beforeJoin, member)).status, 404);
  const afterRemove = await (await f.post(group + '/invites', owner)).text();
  const afterJoin = new URL(afterRemove.match(/id="pw-invite-url" value="([^"]+)"/)[1]).pathname;
  assert.equal((await f.post(afterJoin, member)).status, 303);
  assert.equal((await f.req(main, { headers: { authorization: 'Bearer ' + secondToken } })).status, 401);
  assert.equal((await f.post('/teams/logout', member)).status, 303);
  assert.equal((await f.req(main, { headers: member })).status, 401);
});
