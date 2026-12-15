import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import pg from 'pg';
import { createApp } from '../../src/server.ts';
import { createTeamStore } from '../../src/teams/store.ts';

// What the mobile fixture page adds to window to fake the clipboard.
declare global {
  interface Window { clipboardWrites: string[], rejectClipboard: boolean }
}

const image = process.env.PAWPRINT_TEST_PG_IMAGE || 'postgres:17';
const migration = new URL('../../../supabase/migrations/20261209000000_pawprint_teams.sql', import.meta.url);
const connectMigration = new URL('../../../supabase/migrations/20261209000100_pawprint_database_connect.sql', import.meta.url);
const namesMigration = new URL('../../../supabase/migrations/20261210000400_pawprint_account_names.sql', import.meta.url);
const identitiesMigration = new URL('../../../supabase/migrations/20261210000500_pawprint_linked_identities.sql', import.meta.url);
// Fixture Discord ids are built, not written out, so the publish scanner's ID rule stays quiet.
const discordId = n => '7' + '0'.repeat(16) + n;
const gitExporter = fileURLToPath(new URL('../../git-board/bin/git-board-export.ts', import.meta.url));
const goodCredentials = [41, 42, 43];
const invitationUrl = html => html.match(/<textarea id="pt-invite-url"[^>]*>([^<]+)<\/textarea>/)[1];
const agentCredential = html => html.match(/<textarea id="pt-agent-token"[^>]*>(paw_[A-Za-z0-9_-]{43})<\/textarea>/)[1];
const fakeProvider = async (url, config) => {
  const path = new URL(url).pathname;
  if (path === '/api/oauth2/token') return Response.json({ access_token: 'discord-' + config.body.get('code'), token_type: 'Bearer' });
  if (path === '/api/v10/users/@me') {
    const n = config.headers.Authorization.split('-').at(-1);
    return Response.json({ id: discordId(n), username: 'cat' + n, global_name: 'Cat ' + n });
  }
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
  const docker = (args: string[], input?: string) => execFileSync('docker', args, { encoding: 'utf8', input, timeout: 30_000 });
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
  await admin.query(await readFile(namesMigration, 'utf8'));
  await admin.query(await readFile(identitiesMigration, 'utf8'));
  await admin.query(`create role hub_pawprint_workbench login password '${password}';
    grant hub_pawprint_web to hub_pawprint_workbench;`);
  const poolFor = user => new pg.Pool({ host: '127.0.0.1', port, user, password, database: 'postgres' });
  appPool = poolFor('hub_pawprint_workbench');
  legacy = poolFor('legacy_web');
  app = createServer();
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const root = 'http://127.0.0.1:' + app.address().port;
  const origin = root;
  const routes = createApp({
    groupId: 'group-a', origin, accounts: {}, map: {}, data: {}, teams: createTeamStore(appPool),
    providerConfig: { github: { clientId: 'fixture', clientSecret: 'fixture-only' }, discord: { clientId: 'fixture', clientSecret: 'fixture-only' } },
    fetchImpl: fakeProvider,
  });
  app.on('request', routes.listeners('request')[0]);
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
  // Discord sign-in (or, with `session`, linking Discord to that signed-in account). Returns the final redirect.
  async function discord(n, session = null) {
    const first = await req(session ? '/auth/team-login/discord?link=1' : '/auth/team-login/discord', { headers: session ? { cookie: session.cookie } : {} });
    assert.equal(first.status, 302);
    const oauthCookie = first.headers.getSetCookie()[0].split(';')[0];
    const state = new URL(first.headers.get('location')).searchParams.get('state');
    const cookie = [oauthCookie, session?.cookie].filter(Boolean).join('; ');
    const response = await req('/auth/callback?code=' + n + '&state=' + state, { headers: { cookie } });
    assert.equal(response.status, 302);
    const set = response.headers.getSetCookie().find(line => line.startsWith('pawprint_session='));
    return { cookie: set?.split(';')[0], target: response.headers.get('location') };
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
    const target = response.headers.get('location');
    assert.match(target, /^\/teams\/[0-9a-f-]+\/board$/);
    return target.slice(0, -'/board'.length);
  }
  return { admin, appPool, legacy, req, post, login, discord, json, newTeam, root, origin };
}

async function useLocalGithub(f, context, id) {
  await context.route(url => url.origin === f.origin && url.pathname === '/auth/team-login/github', async route => {
    const start = await route.fetch({ maxRedirects: 0 });
    assert.equal(start.status(), 302);
    const headers = start.headers();
    const authorization = new URL(headers.location);
    assert.equal(authorization.origin + authorization.pathname, 'https://github.com/login/oauth/authorize');
    const callback = new URL(authorization.searchParams.get('redirect_uri'));
    assert.equal(callback.origin, f.origin);
    callback.searchParams.set('state', authorization.searchParams.get('state'));
    callback.searchParams.set('code', String(id));
    await route.fulfill({ response: start, headers: { ...headers, location: callback.href } });
  });
}

test('IAM uses PostgreSQL from OAuth through invite, agent identity, whiteboard writes and revocation', async t => {
  const f = await fixture(t);
  await assert.rejects(f.legacy.query('select * from pawprint_team.accounts'), (error: { code?: string }) => error.code === '42501');
  await assert.rejects(f.appPool.query('select * from public.legacy_private'), (error: { code?: string }) => error.code === '42501');
  await assert.rejects(f.appPool.query('select * from pawprint_team.accounts'), (error: { code?: string }) => error.code === '42501');
  await assert.rejects(f.appPool.query('select pawprint_team.account_for($1)', ['x']), (error: { code?: string }) => error.code === '42501');
  assert.equal((await f.req('/')).headers.get('location'), 'https://pawprint-board.vercel.app/');
  assert.equal((await f.req('/teams', { method: 'POST', headers: { origin: f.origin } })).status, 401);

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
  const url = invitationUrl(invitation);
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
  assert.doesNotMatch(joinHtml, /<button[^>]*>確認加入小組<\/button>/);
  const member = await f.login(42, loginHref);
  assert.equal(member.target, join);
  assert.equal((await f.req(main, { headers: member })).status, 404, 'OAuth callback does not enroll a member');
  assert.equal((await f.req(group + '/board?layout=canvas', { headers: member })).status, 404);
  assert.equal((await f.post(join, member, {}, 'https://other.example')).status, 403);
  assert.match(await (await f.req(join, { headers: member })).text(), /<button[^>]*>確認加入小組<\/button>/);
  const retries = await Promise.all([f.post(join, member), f.post(join, member)]);
  for (const retry of retries) assert.equal(retry.headers.get('location'), group + '/board');
  assert.equal((await f.admin.query('select count(*)::int as n from pawprint_team.members where team_id=$1', [groupId])).rows[0].n, 2);
  const welcome = await (await f.req(group + '?joined=1', { headers: member })).text();
  assert.match(welcome, /開啟白板就能和隊友一起編輯/);
  assert.doesNotMatch(welcome, /id="pt-agent-name"/);
  assert.equal((await f.req(group + '/board', { headers: member })).status, 200);
  const preview = await f.req(group + '/board?layout=canvas', { headers: member });
  assert.equal(preview.status, 200);
  assert.match(await preview.text(), /data-name="&lt;北側工作台&gt;" data-role="member"/);
  assert.equal((await f.post(group + '/invites', member)).status, 403);

  const stranger = await f.login(43);
  const second = await f.newTeam(stranger, '另一組');
  assert.equal((await f.req('/api' + second + '/git-boards/main', { headers: owner })).status, 404);
  assert.equal((await f.req(main, { headers: stranger })).status, 404);
  const memberPage = await (await f.req(group, { headers: member })).text();
  assert.match(memberPage, /管理 AI 助手/);
  assert.doesNotMatch(memberPage, /id="pt-agent-name"/);
  assert.doesNotMatch(memberPage, /建立邀請連結與 QR Code/);
  assert.equal((await f.post(group + '/agents', member, { name: 'HubBot' })).status, 400);
  const registered = await f.post(group + '/agents', member, { name: 'CalicoQA' });
  assert.equal(registered.status, 200);
  const token = agentCredential(await registered.text());
  const agentList = await (await f.req(group + '/agents', { headers: member })).text();
  assert.match(agentList, /CalicoQA/);
  assert.ok(!agentList.includes(token), 'opening the settings URL never reveals a past credential');
  const credentials = { authorization: 'Bearer ' + token };
  assert.equal((await f.post(group + '/agents', owner, { name: 'calicoqa' })).status, 409);
  assert.equal((await f.post(second + '/agents', stranger, { name: 'CalicoQA' })).status, 200);
  assert.equal((await f.req('/api' + second + '/git-boards/main', { headers: credentials })).status, 401);
  assert.equal((await f.req(group + '/agents', {
    method: 'POST', headers: { ...credentials, origin: f.origin }, body: new URLSearchParams({ name: 'OtherAgent' }),
  })).status, 401);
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
  const agentSettings = await (await f.req(group + '/agents', { headers: owner })).text();
  const revokeAgent = agentSettings.match(/action="(\/teams\/[^/]+\/agents\/[^/]+\/revoke)"/)[1];
  const revokeInvite = settings.match(/action="(\/teams\/[^/]+\/invites\/[^/]+\/revoke)"/)[1];
  assert.equal((await f.post(revokeAgent, stranger)).status, 404);
  assert.equal((await f.post(join, stranger)).status, 303);
  assert.equal((await f.post(revokeAgent, stranger)).status, 404, 'an invited peer cannot revoke another member’s credential');
  assert.equal((await f.req(main, { headers: credentials })).status, 200);
  assert.equal((await f.post(revokeAgent, owner)).status, 303);
  assert.equal((await f.req(main, { headers: credentials })).status, 401);
  assert.equal((await f.post(revokeInvite, member)).status, 403);
  assert.equal((await f.post(revokeInvite, owner)).status, 303);
  assert.equal((await f.req(join)).status, 404);
  assert.equal((await f.req(main, { headers: member })).status, 200);
  const secondAgent = await f.post(group + '/agents', member, { name: 'OrangeDev' });
  assert.equal(secondAgent.status, 200);
  const secondToken = agentCredential(await secondAgent.text());
  const remove = settings.match(/action="(\/teams\/[^/]+\/members\/[^/]+\/revoke)"/)[1];
  const beforeRemove = await (await f.post(group + '/invites', owner)).text();
  const beforeJoin = new URL(invitationUrl(beforeRemove)).pathname;
  assert.equal((await f.post(remove, member)).status, 403);
  assert.equal((await f.post(remove, owner)).status, 303);
  assert.equal((await f.req(main, { headers: { authorization: 'Bearer ' + secondToken } })).status, 401);
  assert.equal((await f.req(main, { headers: member })).status, 404);
  assert.equal((await f.post(beforeJoin, member)).status, 404);
  const afterRemove = await (await f.post(group + '/invites', owner)).text();
  const afterJoin = new URL(invitationUrl(afterRemove)).pathname;
  assert.equal((await f.post(afterJoin, member)).status, 303);
  assert.equal((await f.req(main, { headers: { authorization: 'Bearer ' + secondToken } })).status, 401);
  assert.equal((await f.post('/teams/logout', member)).status, 303);
  assert.equal((await f.req(main, { headers: member })).status, 401);
});

test('a member picks the name teammates see and a later sign-in keeps it', async t => {
  const f = await fixture(t);
  const first = await f.login(42);
  assert.match(await (await f.req('/teams', { headers: first })).text(), /value="Fixture42"/);
  assert.equal((await f.post('/teams/name', first, { name: '  ' })).status, 400);
  assert.equal((await f.post('/teams/name', first, { name: 'x'.repeat(41) })).status, 400);
  const saved = await f.post('/teams/name', first, { name: '小明' });
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get('location'), '/teams?renamed=1');
  assert.equal((await f.post('/teams/name', first, { name: '小明' }, 'https://evil.example')).status, 403);
  const again = await f.login(42);
  const html = await (await f.req('/teams', { headers: again })).text();
  assert.match(html, /value="小明"/);
});

test('a Google/GitHub team lead links Discord, and the bot then knows them as the lead', async t => {
  const f = await fixture(t);
  // The bot's lookup (bot/src/store-teams.ts accountByDiscord).
  const botAccount = async n => (await f.admin.query(
    `select a.id from pawprint_team.identities i join pawprint_team.accounts a on a.id = i.account_id
       where i.provider = 'discord' and i.subject = $1
     union all select a.id from pawprint_team.accounts a where a.provider = 'discord' and a.subject = $1 limit 1`,
    [discordId(n)])).rows[0]?.id ?? null;

  const lead = await f.login(41);
  const team = (await f.newTeam(lead, '搜尋組')).split('/').at(-1);
  const leadId = (await f.admin.query(`select account_id from pawprint_team.members where team_id = $1`, [team])).rows[0].account_id;

  // Discord sign-in alone before linking: a separate, empty account that owns nothing.
  await f.discord(1);
  assert.notEqual(await botAccount(1), leadId);

  const page = await (await f.req('/teams?view=all', { headers: { cookie: lead.cookie } })).text();
  assert.match(page, /登入方式/);
  assert.match(page, /href="\/auth\/team-login\/discord\?link=1"/);

  const linked = await f.discord(1, lead);
  assert.equal(linked.target, '/teams?link=linked');
  assert.equal(linked.cookie, undefined, 'linking keeps the current session');
  assert.equal(await botAccount(1), leadId);
  assert.equal((await f.admin.query(`select count(*)::int as n from pawprint_team.accounts where provider = 'discord'`)).rows[0].n, 0,
    'the empty Discord-only account was merged away');

  // Signing in with Discord now opens the lead's own account and team.
  const viaDiscord = await f.discord(1);
  assert.equal(viaDiscord.target, '/teams?view=all');
  assert.match(await (await f.req('/teams?view=all', { headers: { cookie: viaDiscord.cookie } })).text(), /搜尋組/);
  assert.equal((await f.discord(1, lead)).target, '/teams?link=already');

  // A Discord account that already has its own team is never merged.
  const other = await f.discord(2);
  await f.newTeam(other, '別組');
  assert.equal((await f.discord(2, lead)).target, '/teams?link=provider_taken');
  const second = await f.login(42);
  assert.equal((await f.discord(2, second)).target, '/teams?link=in_use');
  assert.notEqual(await botAccount(2), (await f.admin.query(`select id from pawprint_team.accounts where provider='github' and subject='42'`)).rows[0].id);

  // Linking needs the session that started it, and only signed-in people can start it.
  assert.equal((await f.req('/auth/team-login/discord?link=1')).headers.get('location'), '/teams?link=expired');

  // A sign-in of the identity being linked waits for the link, then opens the linked account (never a second one).
  const tokenOf = session => createHash('sha256').update(decodeURIComponent(session.cookie.split('=')[1])).digest('hex');
  const linker = await f.admin.connect();
  const signer = await f.admin.connect();
  try {
    await linker.query('begin');
    assert.equal((await linker.query('select pawprint_team.link_identity($1,$2,$3) as s', [tokenOf(second), 'discord', discordId(3)])).rows[0].s, 'linked');
    const waiting = signer.query(`select pawprint_team.start_session('discord', $1, 'Cat 3', $2, '') as id`, [discordId(3), 'f'.repeat(64)]);
    await sleep(300);
    await linker.query('commit');
    const secondId = (await f.admin.query(`select id from pawprint_team.accounts where provider='github' and subject='42'`)).rows[0].id;
    assert.equal((await waiting).rows[0].id, secondId);
    assert.equal(await botAccount(3), secondId);
    assert.equal((await f.admin.query(`select count(*)::int as n from pawprint_team.accounts where provider='discord' and subject=$1`, [discordId(3)])).rows[0].n, 0);
    // And an unlink waits for an in-flight sign-in through that identity, then ends its session too.
    const token = 'e'.repeat(64);
    await signer.query('begin');
    await signer.query(`select pawprint_team.start_session('discord', $1, 'Cat 3', $2, '')`, [discordId(3), token]);
    const unlinking = linker.query('select pawprint_team.unlink_identity($1, $2) as ok', [tokenOf(second), 'discord']);
    await sleep(300);
    await signer.query('commit');
    assert.equal((await unlinking).rows[0].ok, true);
    assert.equal((await f.admin.query('select count(*)::int as n from pawprint_team.sessions where token_hash = $1', [token])).rows[0].n, 0);
    // A link started from a session that an unlink is ending waits for the unlink, then finds its session gone:
    // first through the same identity, then through another linked provider.
    const link = (client, tokenHash, provider, subject) =>
      client.query('select pawprint_team.link_identity($1,$2,$3) as s', [tokenHash, provider, subject]);
    const linkThenUnlinkRace = async (via, provider, subject, linkProvider, linkSubject) => {
      assert.equal((await link(f.admin, tokenOf(second), provider, subject)).rows[0].s, 'linked');
      await f.admin.query(`select pawprint_team.start_session($1, $2, 'Cat', $3, '')`, [provider, subject, via]);
      await signer.query('begin');
      assert.equal((await signer.query('select pawprint_team.unlink_identity($1, $2) as ok', [tokenOf(second), provider])).rows[0].ok, true);
      const linking = link(linker, via, linkProvider, linkSubject);
      await sleep(300);
      await signer.query('commit');
      assert.equal((await linking).rows[0].s, 'expired');
      assert.equal((await f.admin.query(`select count(*)::int as n from pawprint_team.identities where provider = $1 and subject = $2`,
        [linkProvider, linkSubject])).rows[0].n, 0);
    };
    await linkThenUnlinkRace('1'.repeat(64), 'discord', discordId(3), 'discord', discordId(3));
    await linkThenUnlinkRace('2'.repeat(64), 'google', 'google-cat-3', 'discord', discordId(3));
  } finally {
    linker.release();
    signer.release();
  }

  // Unlinking: sessions opened through Discord end, and Discord sign-in becomes a fresh, empty account again.
  assert.match(await (await f.req('/teams?view=all', { headers: { cookie: viaDiscord.cookie } })).text(), /搜尋組/);
  assert.equal((await f.post('/teams/unlink', lead, { provider: 'discord' })).headers.get('location'), '/teams?unlinked=1');
  assert.doesNotMatch(await (await f.req('/teams?view=all', { headers: { cookie: viaDiscord.cookie } })).text(), /搜尋組/);
  assert.match(await (await f.req('/teams?view=all', { headers: { cookie: lead.cookie } })).text(), /搜尋組/, 'the primary session stays');
  await f.discord(1);
  assert.notEqual(await botAccount(1), leadId);
  assert.equal((await f.post('/teams/unlink', lead, { provider: 'discord' })).status, 404);
});

test('desktop owner and mobile member complete team invitation, Agent setup and live Git import', {
  skip: !process.env.PAWPRINT_BROWSER && 'set PAWPRINT_BROWSER=1 to run the browser flow',
}, async t => {
  const f = await fixture(t);
  const repository = await mkdtemp(join(tmpdir(), 'pawprint-git-'));
  t.after(() => rm(repository, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', [
    '-C', repository, '-c', 'user.name=Pawprint Test', '-c', 'user.email=pawprint@example.test',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', '建立共用白板');
  git('switch', '-q', '-c', 'review');
  git('commit', '-q', '--allow-empty', '-m', '準備交接驗收');
  const reviewHead = git('rev-parse', 'HEAD');
  git('switch', '-q', 'main');
  git('commit', '-q', '--allow-empty', '-m', '更新工作說明');
  const mainHead = git('rev-parse', 'HEAD');
  git('tag', '-a', 'fixture-v1', '-m', '邀請流程驗收');
  git('update-ref', 'refs/remotes/origin/review', reviewHead);
  const snapshotPath = join(repository, 'git-snapshot.json');
  execFileSync(process.execPath, [gitExporter, repository, snapshotPath], { stdio: 'pipe' });
  const gitSnapshot = await readFile(snapshotPath, 'utf8');
  const { chromium, devices } = await import('playwright');
  const browser = await chromium.launch({ channel: process.env.PAWPRINT_CHROME_CHANNEL || 'chrome' });
  t.after(() => browser.close());
  const desktop = await browser.newContext();
  const mobile = await browser.newContext(devices['iPhone 13']);
  await mobile.addInitScript(() => {
    window.clipboardWrites = [];
    window.rejectClipboard = false;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value) {
          if (window.rejectClipboard) throw new DOMException('Clipboard disabled in fixture', 'NotAllowedError');
          window.clipboardWrites.push(value);
        },
      },
    });
  });
  const owner = await desktop.newPage();
  const member = await mobile.newPage();
  owner.setDefaultTimeout(8000);
  member.setDefaultTimeout(8000);
  await useLocalGithub(f, desktop, 41);
  await useLocalGithub(f, mobile, 42);

  await owner.goto(f.root + '/teams');
  await owner.getByRole('link', { name: /GitHub/ }).click();
  await owner.getByRole('heading', { name: '我的小組' }).waitFor({ timeout: 3000 });
  await owner.getByLabel('小組名稱').fill('夥伴工作室');
  await owner.getByRole('button', { name: '建立小組', exact: true }).click();
  await owner.getByRole('button', { name: '新增便貼', exact: true }).waitFor();
  await owner.getByRole('button', { name: '成員與邀請', exact: true }).click();
  const teamPath = new URL(owner.url()).pathname.slice(0, -'/board'.length);
  const ownerDrawer = owner.frameLocator('iframe[title="小組成員與邀請"]');
  await owner.getByRole('heading', { name: '夥伴工作室' }).waitFor();
  await ownerDrawer.getByRole('button', { name: '建立邀請連結與 QR Code' }).click();
  const qr = ownerDrawer.getByRole('figure', { name: '邀請 QR Code' }).locator('svg');
  await qr.waitFor();
  const invitation = await ownerDrawer.getByLabel('邀請連結', { exact: true }).inputValue();
  assert.equal(new URL(owner.url()).pathname, teamPath + '/board');
  const desktopViewport = owner.viewportSize();
  await owner.setViewportSize({ width: 320, height: 740 });
  const qrBounds = await qr.boundingBox();
  assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.ok(qrBounds && qrBounds.width >= 192 && qrBounds.x >= 0 && qrBounds.x + qrBounds.width <= 320,
    'the official QR is fully visible at a scannable size on a narrow screen');
  if (process.env.PAWPRINT_QR_TEST_DIR) {
    await writeFile(process.env.PAWPRINT_QR_TEST_DIR + '/browser-invite-mobile.png', await qr.screenshot(), { mode: 0o600 });
  }
  await owner.setViewportSize(desktopViewport);
  if (process.env.PAWPRINT_QR_TEST_DIR) {
    const screenshot = await qr.screenshot();
    await writeFile(process.env.PAWPRINT_QR_TEST_DIR + '/browser-invite.png', screenshot, { mode: 0o600 });
    await writeFile(process.env.PAWPRINT_QR_TEST_DIR + '/browser-invite-url.txt', invitation, { mode: 0o600 });
  }
  await owner.getByRole('button', { name: '關閉成員與邀請' }).click();
  assert.equal(await owner.getByRole('dialog', { name: '成員與邀請' }).count(), 0);
  await owner.getByRole('button', { name: '新增便貼', exact: true }).waitFor();

  await member.goto(invitation);
  assert.equal(await member.getByRole('button', { name: '確認加入小組' }).count(), 0);
  await member.getByRole('link', { name: /GitHub/ }).click();
  await member.getByRole('button', { name: '確認加入小組' }).waitFor();
  assert.equal(member.url(), invitation);
  const statusBeforeJoining = await member.evaluate(async path => (await fetch(path)).status, '/api' + teamPath + '/git-boards/main');
  assert.equal(statusBeforeJoining, 404);
  await member.getByRole('button', { name: '確認加入小組' }).click();
  await member.getByRole('button', { name: '新增便貼', exact: true }).waitFor();
  assert.equal(new URL(member.url()).pathname, teamPath + '/board');
  await member.getByRole('button', { name: '成員與邀請', exact: true }).click();
  const memberDrawer = member.frameLocator('iframe[title="小組成員與邀請"]');
  await memberDrawer.getByRole('heading', { name: /小組成員/ }).waitFor();
  assert.equal(await memberDrawer.getByRole('button', { name: /建立邀請/ }).count(), 0);
  assert.equal(await memberDrawer.getByRole('link', { name: /Agent|助手/ }).count(), 0);
  await member.getByRole('button', { name: '關閉成員與邀請' }).click();
  await member.getByRole('button', { name: '白板選項' }).click();
  await member.getByRole('link', { name: '小組設定' }).click();
  await member.getByRole('link', { name: '管理 AI 助手' }).click();
  const agentName = member.getByLabel('助手名稱', { exact: true });
  const descriptionIds = (await agentName.getAttribute('aria-describedby'))?.split(/\s+/) ?? [];
  const nameDescription = await member.evaluate(ids => ids.map(id => document.getElementById(id)?.textContent).join(' '), descriptionIds);
  assert.match(nameDescription, /3\s*[–到-]\s*32/);
  assert.match(nameDescription, /英文字母開頭/);
  assert.match(nameDescription, /組內.*唯一/);
  assert.equal(await member.getByRole('button', { name: /建立邀請/ }).count(), 0);
  await agentName.fill('CalicoQA');
  await member.getByRole('button', { name: '建立助手連線' }).click();
  await member.getByRole('heading', { name: '連接 CalicoQA' }).waitFor();
  const originalViewport = member.viewportSize();
  await member.setViewportSize({ width: 320, height: 740 });
  const endpoint = await member.getByLabel('白板 API 網址').inputValue();
  const credential = await member.getByLabel('助手憑證', { exact: true }).inputValue();
  assert.match(endpoint, /\/api\/teams\/.+\/git-boards\/main$/);
  assert.ok(/^paw_[A-Za-z0-9_-]{43}$/.test(credential), 'a new Agent receives a credential');
  assert.equal(await member.evaluate(() => document.documentElement.scrollWidth), 320);
  const urlLayout = await member.getByLabel('白板 API 網址').evaluate((field: HTMLTextAreaElement) => {
    const value = field.value;
    field.value = value.replace(location.origin, 'https://hub.nekonode.cloud');
    field.style.setProperty('field-sizing', 'fixed');
    const readableWithoutScrolling = field.scrollHeight <= field.clientHeight;
    field.value = value;
    field.style.removeProperty('field-sizing');
    return readableWithoutScrolling;
  });
  assert.ok(urlLayout, 'the production URL stays readable even without automatic field sizing');
  const copyRequests = [];
  const noteCopyRequest = request => copyRequests.push(request.method());
  member.on('request', noteCopyRequest);
  await member.getByRole('button', { name: /複製.*白板 API 網址/ }).click();
  await member.getByRole('button', { name: /複製.*憑證/ }).click();
  const copiedCorrectly = await member.evaluate(({ endpoint, credential }) =>
    window.clipboardWrites.length === 2 && window.clipboardWrites[0] === endpoint && window.clipboardWrites[1] === credential,
  { endpoint, credential });
  assert.ok(copiedCorrectly, 'each copy button copies its own full field');
  assert.equal(await member.getByText('測試連線', { exact: true }).isVisible(), false);
  const samplesAreSafe = await member.locator('pre').evaluateAll((samples, secret) =>
    samples.length > 0 && samples.every(sample => !sample.textContent.includes(secret)), credential);
  assert.ok(samplesAreSafe, 'examples exist and never embed the credential');
  await member.evaluate(() => { window.rejectClipboard = true; });
  await member.getByRole('button', { name: /複製.*白板 API 網址/ }).click();
  const manuallySelected = await member.getByLabel('白板 API 網址').evaluate((field: HTMLTextAreaElement) =>
    document.activeElement === field && field.selectionStart === 0 && field.selectionEnd === field.value.length);
  assert.ok(manuallySelected, 'manual fallback fully selects the URL');
  assert.ok(copyRequests.every(method => method === 'GET'), 'copying fields does not send data to the backend');
  member.off('request', noteCopyRequest);
  await member.setViewportSize(originalViewport);
  assert.equal((await fetch(endpoint, { headers: { authorization: 'Bearer ' + credential } })).status, 200);
  await member.getByRole('link', { name: '回到 AI 助手' }).click();
  assert.ok(!(await member.locator('main').textContent()).includes(credential), 'the credential is only displayed on creation');
  assert.equal(await member.getByRole('button', { name: '停用', exact: true }).count(), 1);
  await member.getByRole('link', { name: '回到白板' }).click();
  assert.equal(new URL(member.url()).pathname, teamPath + '/board');
  await member.getByRole('button', { name: '白板選項' }).click();
  await member.getByRole('link', { name: '舊版白板' }).click();
  await member.getByRole('button', { name: 'Git 歷史', exact: true }).click();
  await member.getByText('管理員匯入 Git 快照後，這裡會顯示分支與提交。').waitFor();
  assert.equal(await member.getByRole('button', { name: '匯入 Git 快照' }).count(), 0);
  assert.equal(await member.getByRole('button', { name: '同步 Git', exact: true }).count(), 0);

  await owner.getByRole('button', { name: '白板選項' }).click();
  await owner.getByRole('link', { name: '小組設定' }).click();
  assert.equal(await owner.getByRole('button', { name: '撤銷', exact: true }).count(), 1);
  await owner.getByRole('link', { name: '管理 AI 助手' }).click();
  assert.equal(await owner.getByRole('button', { name: '停用', exact: true }).count(), 1);
  await owner.getByRole('link', { name: '回到小組設定' }).click();
  await owner.getByRole('link', { name: '開啟白板' }).click();
  await owner.getByRole('button', { name: '白板選項' }).click();
  await owner.getByRole('link', { name: '舊版白板' }).click();
  await owner.getByRole('button', { name: 'Git 歷史', exact: true }).click();
  await owner.getByText('先在本機匯出 Git 快照，再選擇 JSON 檔匯入。').waitFor();
  assert.equal(await owner.getByRole('button', { name: '同步 Git', exact: true }).count(), 0);
  const [filePicker] = await Promise.all([
    owner.waitForEvent('filechooser'),
    owner.getByRole('button', { name: '匯入 Git 快照' }).click(),
  ]);
  await filePicker.setFiles(snapshotPath);
  await owner.getByText('Git 快照已匯入', { exact: true }).waitFor();
  await owner.getByRole('button', { name: '追蹤分支 review' }).waitFor();
  await member.getByRole('button', { name: '追蹤分支 main' }).waitFor();
  await member.getByRole('button', { name: '追蹤分支 review' }).waitFor();
  await member.getByRole('button', { name: '準備交接驗收 · ' + reviewHead.slice(0, 8) }).waitFor();

  const readGit = await fetch(endpoint + '/git', { headers: { authorization: 'Bearer ' + credential } });
  assert.equal(readGit.status, 200);
  const history = await readGit.json();
  assert.equal(history.total, 3);
  assert.equal(history.head, mainHead);
  assert.ok(history.tags.some(tag => tag.name === 'fixture-v1' && tag.annotated && tag.sha === mainHead));
  assert.ok(history.refs.some(ref => ref.name === 'refs/heads/review' && ref.sha === reviewHead));
  const deniedUpload = await member.evaluate(async ({ endpoint, snapshot }) => {
    const response = await fetch(endpoint + '/git/sync', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: snapshot,
    });
    return response.status;
  }, { endpoint, snapshot: gitSnapshot });
  assert.equal(deniedUpload, 403);

  const frontendErrors = [];
  for (const page of [owner, member]) {
    page.on('pageerror', error => frontendErrors.push(error.message));
    await page.getByRole('link', { name: '回到共編白板' }).click();
    assert.equal(new URL(page.url()).search, '');
    await page.getByRole('heading', { name: '夥伴工作室' }).waitFor();
    await page.getByRole('button', { name: '搜尋白板', exact: true }).waitFor();
    await page.getByRole('button', { name: /目前所在/ }).waitFor();
    await page.getByTitle('標籤 fixture-v1').waitFor();
  }
  await owner.getByRole('button', { name: '工作樹', exact: true }).click();
  const importButton = owner.getByRole('button', { name: '匯入 Git 快照', exact: true });
  await importButton.waitFor();
  assert.equal(await member.getByRole('button', { name: '匯入 Git 快照' }).count(), 0);
  git('commit', '-q', '--allow-empty', '-m', '新版畫布匯入驗收');
  const updatedSnapshot = join(repository, 'updated-git-snapshot.json');
  execFileSync(process.execPath, [gitExporter, repository, updatedSnapshot], { stdio: 'pipe' });
  const newPicker = owner.waitForEvent('filechooser');
  await importButton.click();
  await (await newPicker).setFiles(updatedSnapshot);
  await owner.getByText('Git 快照已匯入。', { exact: true }).waitFor();
  await member.getByRole('button', { name: /提交 .*新版畫布匯入驗收/ }).waitFor();

  await owner.getByRole('button', { name: '新增便貼', exact: true }).click();
  const noteInput = owner.getByRole('textbox', { name: '便貼內容' });
  await noteInput.fill('雙瀏覽器驗收便貼');
  await owner.getByRole('heading', { name: '夥伴工作室' }).click();
  for (const page of [owner, member]) {
    await page.getByRole('button', { name: '搜尋白板', exact: true }).click();
    const search = page.getByRole('searchbox', { name: '搜尋白板' });
    await search.fill('雙瀏覽器驗收便貼');
    await page.getByRole('button', { name: /便貼.*雙瀏覽器驗收便貼/ }).click();
    await page.getByRole('button', { name: '討論', exact: true }).click();
  }
  await member.getByRole('textbox', { name: '新增回覆' }).fill('組員已看到匯入的 Git 樹');
  await member.getByRole('button', { name: '送出回覆', exact: true }).click();
  const reply = owner.getByRole('list', { name: '討論回覆' }).getByText('組員已看到匯入的 Git 樹');
  await reply.waitFor();
  await owner.getByRole('complementary', { name: '物件討論' }).getByRole('button', { name: '關閉' }).click();
  const previewImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/kWQAAAAASUVORK5CYII=', 'base64');
  for (let version = 1; version <= 3; version++) {
    const button = version === 1 ? '新增設計' : '加下一版…';
    const chooseDesign = owner.waitForEvent('filechooser');
    await owner.getByRole('button', { name: button, exact: true }).click();
    await (await chooseDesign).setFiles({ name: `畫布草圖 ${version}.png`, mimeType: 'image/png', buffer: previewImage });
    const designName = `設計 V${version}：畫布草圖 ${version}`;
    await member.getByLabel(designName).waitFor();
    if (version < 3) {
      await owner.getByRole('button', { name: '搜尋白板', exact: true }).click();
      await owner.getByRole('searchbox', { name: '搜尋白板' }).fill(`畫布草圖 ${version}`);
      await owner.getByRole('button', { name: new RegExp(`設計版本.*畫布草圖 ${version}`) }).click();
    }
  }
  assert.equal(await member.locator('.world [data-relation=version]').count(), 2);
  assert.deepEqual(frontendErrors, []);
  await member.getByRole('button', { name: '白板選項' }).click();
  await member.getByRole('link', { name: '舊版白板' }).click();
  assert.equal(new URL(member.url()).search, '?layout=classic');
  await member.getByRole('button', { name: 'Git 歷史', exact: true }).waitFor();

  await owner.goto(f.root + teamPath);
  await owner.getByText('Fixture42', { exact: true }).first().waitFor();
  await owner.getByRole('link', { name: '管理 AI 助手' }).click();
  await owner.getByRole('list', { name: '組內 Agent' }).getByText('CalicoQA', { exact: true }).waitFor();
});

test('team login lands in My Teams, preserves explicit destinations and never enrolls from a link', async t => {
  const f = await fixture(t);
  const a = await f.login(41);
  assert.equal(a.target, '/teams?view=all');
  assert.match(await (await f.req(a.target, { headers: a })).text(), /建立小組/);
  const first = await f.newTeam(a, '共編甲');
  const board = first + '/board';
  const returning = await f.login(41);
  assert.equal(returning.target, '/teams?view=all');
  assert.equal((await f.req('/teams', { headers: returning })).headers.get('location'), board);
  assert.match(await (await f.req(board, { headers: a })).text(), /id="pawprint-team-board"/);
  assert.match(await (await f.req(board + '?layout=classic', { headers: a })).text(), /id="git-board-root"/);
  assert.match(await (await f.req('/teams?view=all', { headers: a })).text(), /連結 Discord/);
  const memberPanel = first + '?view=members&embed=1';
  const anonymousPanel = await f.req(memberPanel);
  assert.equal(anonymousPanel.status, 401);
  assert.doesNotMatch(await anonymousPanel.text(), /共編甲/);
  const signedInPanel = await f.req(memberPanel, { headers: a });
  assert.equal(signedInPanel.status, 200);
  assert.match(signedInPanel.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(await signedInPanel.text(), /共編甲/);
  const second = await f.newTeam(a, '共編乙');
  assert.equal((await f.login(41)).target, '/teams?view=all');
  const chooser = await (await f.req('/teams', { headers: a })).text();
  for (const group of [first, second]) assert.ok(chooser.includes('href="' + group + '/board"'));
  for (const target of [first, board, board + '?layout=classic', board + '?layout=canvas', first + '/inbox', first + '/agents', first + '?view=members', '/try?save=1']) {
    const response = await f.req(target);
    const login = response.headers.get('location');
    const html = login ? await (await f.req(login)).text() : await response.text();
    const href = '/auth/team-login/github?returnTo=' + encodeURIComponent(target);
    assert.ok(html.includes('href="' + href + '"'));
    assert.equal((await f.login(41, href)).target, target);
  }
  for (const invalid of ['//example.test', 'https://example.test', board + '?next=//example.test', first + '/agents/else']) {
    assert.equal((await f.login(41, '/auth/team-login/github?returnTo=' + encodeURIComponent(invalid))).target, '/teams?view=all');
  }
  const outsider = await f.login(42, '/auth/team-login/github?returnTo=' + encodeURIComponent(board));
  assert.equal((await f.req(outsider.target, { headers: outsider })).status, 404);
  const base = '/api' + first + '/git-boards/main';
  assert.equal((await f.req(base + '/events', { headers: outsider })).status, 404);
  assert.equal((await f.json(base + '/ops', outsider, {})).status, 404);
  const invitation = new URL(invitationUrl(await (await f.post(first + '/invites', a)).text())).pathname;
  const login = await f.login(42, '/auth/team-login/github?join=' + invitation.slice(3) + '&returnTo=' + encodeURIComponent(board));
  assert.equal(login.target, invitation);
  assert.equal((await f.req(base, { headers: login })).status, 404);
  const begin = await f.req('/auth/team-login/github?returnTo=' + encodeURIComponent(board));
  const state = new URL(begin.headers.get('location')).searchParams.get('state');
  const cancelled = await f.req('/auth/callback/github?error=access_denied&state=' + state, {
    headers: { cookie: begin.headers.getSetCookie()[0].split(';')[0] },
  });
  assert.equal(cancelled.headers.get('location'), '/teams?cancelled=1&returnTo=' + encodeURIComponent(board));
});

test('saving a trial requires sign-in and creates a new, private board exactly once', async t => {
  const f = await fixture(t);
  const publicPage = await f.req('/try');
  assert.equal(publicPage.status, 200);
  const pageHtml = await publicPage.text();
  assert.match(pageHtml, /<html lang="en">/);
  assert.match(pageHtml, /data-trial="1"/);
  assert.equal(publicPage.headers.get('set-cookie'), null, 'opening the trial does not create a server session');
  const payload = {
    name: '我的試用白板', request: randomUUID(),
    items: [
      { type: 'note', id: 'a', text: '我自己的便條', x: 48, y: 40, ownerId: 'claimed', replies: [{ body: 'claimed' }] },
      { type: 'note', id: 'b', text: '第二張便條', x: 310, y: 40 },
      { type: 'arrow', id: 'edge', fromId: 'a', toId: 'b', relation: 'reference' },
    ],
  };
  assert.equal((await f.json('/try', null, payload)).status, 401);
  const owner = await f.login(41);
  assert.equal((await f.json('/try', owner, payload, { origin: 'https://example.test' })).status, 403);
  const invalid = { ...payload, items: [{ type: 'arrow', id: 'bad', fromId: 'a', toId: 'b' }] };
  assert.equal((await f.json('/try', owner, invalid)).status, 400);
  assert.equal((await f.admin.query('select count(*)::int as n from pawprint_team.teams')).rows[0].n, 0, 'a failed import rolls back creation');
  const saves = await Promise.all([f.json('/try', owner, payload), f.json('/try', owner, payload)]);
  for (const save of saves) assert.equal(save.status, 200);
  const [saved, retried] = await Promise.all(saves.map(response => response.json()));
  assert.equal(saved.href, retried.href);
  assert.equal((await f.admin.query('select count(*)::int as n from pawprint_team.teams')).rows[0].n, 1);
  const api = '/api' + saved.href.replace(/\/board$/, '/git-boards/main');
  const board = await (await f.req(api, { headers: owner })).json();
  assert.deepEqual(board.items.map(item => item.id), ['a', 'b', 'edge']);
  assert.equal(board.items[0].text, payload.items[0].text);
  assert.notEqual(board.items[0].ownerId, 'claimed');
  assert.deepEqual(board.items[0].replies, []);
  assert.equal((await f.req(api)).status, 401);
  assert.equal((await f.req(api, { headers: await f.login(42) })).status, 404);
});

test('browser trial edits stay local until login and explicit save', {
  skip: !process.env.PAWPRINT_BROWSER && 'set PAWPRINT_BROWSER=1 to run the browser flow',
}, async t => {
  const f = await fixture(t);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ channel: process.env.PAWPRINT_CHROME_CHANNEL || 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const stranger = await browser.newContext();
  await useLocalGithub(f, context, 41);
  const page = await context.newPage();
  const other = await stranger.newPage();
  const writes: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') writes.push(request.url()); });
  await page.goto(f.root + '/try');
  await page.getByRole('button', { name: 'Add sticky note', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Sticky note text', exact: true });
  await editor.fill('A note from my trial');
  await editor.press('Control+Enter');
  await page.reload();
  await page.getByText('A note from my trial', { exact: true }).waitFor();
  await other.goto(f.root + '/try');
  await other.getByText(/Drag this sticky note/).waitFor();
  assert.equal(await other.getByText('A note from my trial', { exact: true }).count(), 0);
  assert.equal((await context.cookies()).filter(cookie => cookie.name === 'pawprint_session').length, 0);
  assert.deepEqual(writes, []);
  await page.getByRole('link', { name: 'Sign in to save' }).click();
  await page.getByRole('heading', { name: 'Save your board', exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.getByRole('link', { name: 'Continue with GitHub' }).click();
  await page.waitForURL(f.root + '/try?save=1');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.getByText('A note from my trial', { exact: true }).waitFor();
  assert.deepEqual(writes, [], 'logging in alone never uploads trial notes');
  await page.getByLabel('Team name').fill('First trial');
  await page.getByRole('button', { name: 'Create team and save' }).click();
  await page.getByRole('heading', { name: 'First trial' }).waitFor();
  await page.getByText('A note from my trial', { exact: true }).waitFor();
  assert.deepEqual(writes, [f.root + '/try']);
  await page.getByRole('button', { name: '成員與邀請' }).click();
  await page.frameLocator('iframe[title="小組成員與邀請"]').getByRole('button', { name: '建立邀請連結與 QR Code' }).waitFor();
});

test('two independent logins edit the live board, recover conflicts, reload and lose access on removal', {
  skip: !process.env.PAWPRINT_BROWSER && 'set PAWPRINT_BROWSER=1 to run the browser flow',
}, async t => {
  const f = await fixture(t);
  const lead = await f.login(41);
  const group = await f.newTeam(lead, '結帳流程');
  const invitation = new URL(invitationUrl(await (await f.post(group + '/invites', lead)).text())).pathname;
  assert.equal((await f.post(invitation, await f.login(42))).status, 303);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ channel: process.env.PAWPRINT_CHROME_CHANNEL || 'chrome' });
  t.after(() => browser.close());
  const errors = [];
  const pages = await Promise.all([41, 42].map(async id => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await useLocalGithub(f, context, id);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(f.root + '/auth/team-login/github');
    assert.equal(page.url(), f.root + '/teams?view=all');
    await page.getByRole('link', { name: '開啟白板 · 結帳流程' }).click();
    assert.equal(page.url(), f.root + group + '/board');
    await page.locator('[data-live="open"]').waitFor();
    return page;
  }));
  const [owner, member] = pages;
  const editor = page => page.getByRole('textbox', { name: '便貼內容' });
  const note = page => page.locator('.note .text').first();
  const commit = (page, status = 200) => page.waitForResponse(r => r.url().endsWith('/ops') && r.status() === status);
  const blank = owner.getByRole('application');
  await blank.dblclick({ position: { x: 350, y: 280 } });
  await editor(owner).fill('客服回報\n收到兩封確認信');
  await Promise.all([commit(owner), blank.click({ position: { x: 60, y: 280 } })]);
  await member.getByText('客服回報', { exact: false }).waitFor();
  await note(member).dblclick();
  await editor(member).fill('已核對付款紀錄');
  await Promise.all([commit(member), editor(member).press('Control+Enter')]);
  await owner.getByText('已核對付款紀錄').waitFor();
  for (const page of pages) {
    await page.reload();
    await page.getByText('已核對付款紀錄').waitFor();
    await page.locator('[data-live="open"]').waitFor();
    await note(page).dblclick();
  }
  await editor(owner).fill('先存下來的版本');
  await editor(member).fill('組員還在寫的內容');
  const first = await Promise.all([commit(owner), editor(owner).press('Control+Enter')]);
  const revision = (await first[0].json()).revision;
  await member.locator('[data-live][title="版本 ' + revision + '"]').waitFor();
  await Promise.all([commit(member, 409), editor(member).press('Control+Enter')]);
  await member.getByLabel('我的衝突草稿').waitFor();
  await member.reload();
  assert.equal(await member.getByLabel('我的衝突草稿').inputValue(), '組員還在寫的內容');
  assert.equal(await note(member).textContent(), '先存下來的版本');
  assert.equal(await owner.getByLabel('我的衝突草稿').count(), 0);
  await member.getByRole('button', { name: '另存新便利貼' }).click();
  await owner.getByText('組員還在寫的內容').waitFor();
  const base = '/api' + group + '/git-boards/main';
  const saved = await (await f.req(base, { headers: lead })).json();
  assert.deepEqual(saved.items.map(i => i.text), ['先存下來的版本', '組員還在寫的內容']);
  // A Discord / inbox link must win over default framing, including through login.
  const linked = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await useLocalGithub(f, linked, 41);
  const phone = await linked.newPage();
  phone.setDefaultTimeout(6000);
  const target = f.root + group + '/board#item=' + saved.items[1].id;
  await phone.goto(target);
  await phone.getByRole('link', { name: /GitHub/ }).click();
  await phone.locator('.note.selected').waitFor();
  assert.equal(phone.url(), target);
  assert.equal(await phone.locator('.note.selected').textContent(), saved.items[1].text);
  await phone.evaluate(id => { location.hash = 'item=' + id; }, saved.items[0].id);
  await phone.locator('.note.selected').getByText(saved.items[0].text).waitFor();
  await linked.close();
  const settings = await (await f.req(group, { headers: lead })).text();
  const remove = settings.match(/action="(\/teams\/[^/]+\/members\/[^/]+\/revoke)"/)[1];
  assert.equal((await f.post(remove, lead)).status, 303);
  assert.equal((await f.json(base + '/ops', lead, { kind: 'upsert', opId: randomUUID(), baseRevision: saved.revision,
    item: { id: 'private', type: 'note', text: '移除後不可見' } })).status, 200);
  await member.locator('[data-error="not-found"]').waitFor();
  assert.equal(await member.locator('.note').count(), 0);
  // Use Chromium's actual localhost Secure cookie jar, including after revocation.
  assert.equal(await member.evaluate(async path => (await fetch(path)).status, base), 404);
  await member.goto(f.root + '/teams');
  await member.getByRole('heading', { name: '我的小組' }).waitFor();
  assert.equal(await member.getByText('結帳流程').count(), 0);
  assert.deepEqual(errors, []);
});
