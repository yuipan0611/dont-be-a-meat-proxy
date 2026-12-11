import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { createApp } from '../../src/server.ts';
import { agentAuthenticator } from '../../src/git-board-agents.ts';
import { createBoardStore } from '../../git-board/store.ts';
import type { AddressInfo } from 'node:net';

type FlowOptions = { invite?: string, link?: string, legacy?: boolean, claims?: Record<string, unknown> };

const container = 'l10-test-' + process.pid;
const image = 'pgvector/pgvector:pg18@sha256:38681dc6eaf55308e2a4c6de392d131652dcfac70e1263e35cd9b5ea3fe39782';
const password = randomBytes(32).toString('hex');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256' };
const owner = '00000000-0000-4000-8000-0000000000a1';
const origin = 'https://hub.example';
const loginRole = groupId => 'hub_web_' + createHash('sha256').update(groupId).digest('hex').slice(0, 40);
const guildId = '100000000000000001';
const fakeEmail = 'shared@example.invalid';
const clock = Date.now();
const pgCommand = (sql, ...args) => execFileSync('docker',
  ['exec', '-i', container, 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', ...args],
  { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const config = Object.fromEntries(['discord', 'github', 'google'].map(p => [p, { clientId: p + '-client', clientSecret: p + '-secret' }]));
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
let port;

before(async () => {
  execFileSync('docker', ['run', '-d', '--rm', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=scram-sha-256',
    '-e', 'POSTGRES_PASSWORD=' + password, '-p', '127.0.0.1::5432', image]);
  for (let attempt = 0; ; attempt++) {
    try {
      execFileSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], { stdio: 'ignore' });
      break;
    } catch (e) {
      if (attempt === 100) throw e;
      await delay(250);
    }
  }
  port = Number(execFileSync('docker', ['port', container, '5432/tcp'], { encoding: 'utf8' }).trim().split(':').at(-1));
  pgCommand('create database hub;');
  const dir = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of readdirSync(dir).sort()) pgCommand(readFileSync(new URL(file, dir)), '-d', 'hub');
  pgCommand(readFileSync(new URL('../../../supabase/seed.sql', import.meta.url)), '-d', 'hub');
  pgCommand(`insert into groups (id,display_name,project_key,mail_hostname)
    values ('group-b','B 組','/data/projects/group-b','group-b.example');
    create role "${loginRole('group-a')}" login password '${password}';
    create role "${loginRole('group-b')}" login password '${password}';
    grant hub_web to "${loginRole('group-a')}", "${loginRole('group-b')}";`, '-d', 'hub');
});
after(() => execFileSync('docker', ['rm', '-f', container], { stdio: 'ignore' }));

function fakeOAuth() {
  const issued = new Map();
  async function fetchImpl(url, opts) {
    const { hostname, pathname } = new URL(url);
    if (pathname === '/oauth2/v3/certs') return Response.json({ keys: [jwk] });
    if (opts.method === 'POST') {
      const code = opts.body.get('code');
      const flow = issued.get(code);
      assert.ok(flow, 'test authorization code was issued');
      const provider = { 'discord.com': 'discord', 'github.com': 'github', 'oauth2.googleapis.com': 'google' }[hostname];
      assert.equal(provider, flow.provider);
      assert.equal(opts.body.get('redirect_uri'), flow.location.searchParams.get('redirect_uri'));
      if (provider !== 'discord') {
        assert.equal(flow.location.searchParams.get('code_challenge_method'), 'S256');
        const verifier = opts.body.get('code_verifier');
        assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
        assert.equal(createHash('sha256').update(verifier).digest('base64url'), flow.location.searchParams.get('code_challenge'));
      }
      if (provider === 'google') {
        assert.equal(flow.location.searchParams.get('scope'), 'openid');
        const iat = Math.floor(clock / 1000);
        const payload = { iss: 'https://accounts.google.com', aud: 'google-client', iat, exp: iat + 600, sub: flow.subject,
          nonce: flow.location.searchParams.get('nonce'), email: fakeEmail, ...flow.claims };
        const body = encode({ alg: 'RS256', kid: 'test-key' }) + '.' + encode(payload);
        const signature = sign('sha256', Buffer.from(body), privateKey).toString('base64url');
        return Response.json({ id_token: body + '.' + signature, access_token: 'fake-google-access', refresh_token: 'fake-google-refresh' });
      }
      if (provider === 'github') assert.equal(flow.location.searchParams.get('scope') ?? '', '');
      return Response.json({ access_token: code, refresh_token: 'fake-provider-refresh' });
    }
    const flow = issued.get(opts.headers.Authorization.slice('Bearer '.length));
    if (hostname === 'api.github.com') return Response.json({ id: +flow.subject, login: 'octocat', email: fakeEmail });
    assert.equal(hostname, 'discord.com');
    return Response.json({ id: flow.subject, username: 'Discord user', email: fakeEmail });
  }
  return { issued, fetchImpl };
}

async function fixture(t, groupId = 'group-a') {
  const pool = new pg.Pool({ host: '127.0.0.1', port, database: 'hub', user: loginRole(groupId), password });
  const spool = await mkdtemp(join(tmpdir(), 'l10-spool-'));
  t.after(() => pool.end());
  t.after(() => rm(spool, { recursive: true, force: true }));
  const { createAccountStore } = await import('../../src/auth/store.ts');
  const { createDeviceStore } = await import('../../../client/device-store.mjs');
  const { createDeviceAccess } = await import('../../../client/device-access.mjs');
  const { createSpoolApplier } = await import('../../../client/token-applier.mjs');
  const accounts = createAccountStore({ pool, groupId, guildId });
  const devices = createDeviceAccess({
    store: createDeviceStore({ pool, groupId, actorType: 'member' }),
    applier: createSpoolApplier({ dir: spool, groupId, timeoutMs: 1500, pollMs: 10 }),
    hubUrl: origin, actorType: 'member',
  });
  const oauth = fakeOAuth();
  let offset = 0;
  const app = createApp({ data: { snapshot: async () => ({ items: [groupId] }) }, accounts, devices, map: {},
    groupId, origin, providerConfig: config, fetchImpl: oauth.fetchImpl, now: () => clock + offset });
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }));
  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}${path}`, { redirect: 'manual', headers });
  const post = (path: string, cookie: string, data: Record<string, any> = {}, sendOrigin = origin) =>
    fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}${path}`, {
    redirect: 'manual', method: 'POST', headers: { origin: sendOrigin, cookie }, body: new URLSearchParams(data),
  });
  const session = response => response.headers.getSetCookie().find(c => c.startsWith('hub_session='))?.split(';')[0];
  async function flow(provider, subject, { invite, link, legacy, claims }: FlowOptions = {}) {
    const path = legacy ? '/auth/login' : '/auth/login/' + provider;
    const response = link ? await post('/auth/link/' + provider, link) : invite
      ? await post('/invite/' + invite, '', { provider }) : await get(path);
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location'));
    const state = location.searchParams.get('state'), code = randomBytes(16).toString('hex');
    oauth.issued.set(code, { location, provider, subject, claims });
    const headers = { cookie: [response.headers.getSetCookie()[0].split(';')[0], link].filter(Boolean).join('; ') };
    const callback = legacy ? '/auth/callback' : '/auth/callback/' + provider;
    return { done: (route = callback, h: Record<string, string> = headers) => get(`${route}?code=${code}&state=${state}`, h), state, headers };
  }
  async function login(provider = 'discord', subject = '200000000000000001', opts: FlowOptions = { legacy: true }) {
    const response = await (await flow(provider, subject, opts)).done();
    assert.equal(response.status, 302, await response.text());
    const cookie = session(response);
    assert.ok(cookie);
    return cookie;
  }
  async function invite(cookie: string, name: string, hours?: string) {
    const res = await post('/auth/invites', cookie, { name, ...(hours === undefined ? {} : { hours }) });
    assert.equal(res.status, 201, await res.clone().text());
    return (await res.text()).match(/\/invite\/([A-Za-z0-9_-]{43})/)[1];
  }
  const observed = new Set();
  async function spoolReceipt(op, respond = true) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const files = await readdir(join(spool, 'requests')).catch(e => {
        if (e.code === 'ENOENT') return [];
        throw e;
      });
      for (const file of files) {
        const request = JSON.parse(await readFile(join(spool, 'requests', file), 'utf8'));
        if (request.op !== op || observed.has(file)) continue;
        observed.add(file);
        const raw = request.credential_ref && (await readFile(join(spool, request.credential_ref), 'utf8')).trim();
        if (respond) await writeFile(join(spool, 'receipts', file), JSON.stringify({
          request_id: request.request_id, status: 'applied', probe: op === 'revoke' ? 401 : 200, config_revision: 1,
        }));
        return { request, raw };
      }
      await delay(10);
    }
    assert.fail('no TokenApplier request');
  }
  return { get, post, flow, login, invite, spoolReceipt, pool, session, advance: ms => { offset += ms; } };
}

const sql = text => pgCommand(text, '-d', 'hub');
const memberId = (name, group = 'group-a') => sql(`select id from members where display_name='${name}' and group_id='${group}'`);

test('GitHub and Google invitations each create one identity, even with identical email', async t => {
  const f = await fixture(t), ownerSession = await f.login();
  const first = await f.invite(ownerSession, 'Anne');
  const second = await f.invite(ownerSession, 'Bo', '24');
  const page = await f.get('/invite/' + first);
  assert.match(await page.text(), /A 組[\s\S]*Discord[\s\S]*GitHub[\s\S]*Google/);
  assert.equal(page.headers.get('referrer-policy'), 'strict-origin');
  assert.equal(sql(`select count(*) from member_invites where token_hash='${first}'`), '0');
  const a = await f.login('github', '101', { invite: first });
  const b = await f.login('google', 'google-202', { invite: second });
  assert.equal((await (await f.get('/api/me', { cookie: a })).json()).name, 'Anne');
  assert.equal((await (await f.get('/api/me', { cookie: b })).json()).name, 'Bo');
  assert.equal(sql("select string_agg(provider || ':' || subject, ',' order by provider) from member_identities where subject in ('101','google-202')"), 'github:101,google:google-202');
  assert.equal(sql("select count(distinct member_id) from member_identities where subject in ('101','google-202')"), '2');
  assert.equal(sql(`select count(*) from member_identities where row_to_json(member_identities)::text like '%${fakeEmail}%' or row_to_json(member_identities)::text like '%fake-provider-refresh%'`), '0');
  assert.equal(sql("select count(*) from member_invites where used_by_member in (select id from members where display_name in ('Anne','Bo'))"), '2');
  assert.equal((await f.post('/auth/invites', a, { name: 'Unauthorized' })).status, 403);
  assert.match(await (await f.get('/auth/settings', { cookie: a })).text(), /綁定 Discord 後，可選擇加收私訊/);
});

test('an invitation is consumed once under concurrency and rejects expired or revoked codes', async t => {
  const f = await fixture(t), cookie = await f.login();
  const code = await f.invite(cookie, 'Race');
  const [left, right] = await Promise.all([f.flow('github','301',{ invite: code }), f.flow('google','google-302',{ invite: code })]);
  assert.deepEqual((await Promise.all([left.done(), right.done()])).map(r => r.status).sort(), [302, 403]);
  assert.equal(sql("select count(*) from member_logins where display_name='Race'"), '1');
  assert.equal((await f.get('/invite/' + code)).status, 403);
  assert.throws(() => sql(`update member_invites set used_at=null, used_by_member=null
    where token_hash='${createHash('sha256').update(code).digest('hex')}'`), /immutable/);
  for (const condition of ['expires_at=now()', 'revoked_at=now()']) {
    const unused = await f.invite(cookie, 'Never joined');
    const attempt = await f.flow('github','303',{ invite: unused });
    sql(`update member_invites set ${condition} where token_hash='${createHash('sha256').update(unused).digest('hex')}'`);
    assert.equal((await attempt.done()).status, 403);
  }
  assert.equal(memberId('Never joined'), '');
});

test('uninvited sign-in, provider mix-up, missing cookie, replay and stale state cannot create a member', async t => {
  const f = await fixture(t);
  const unknown = await f.flow('github', '401');
  assert.equal((await unknown.done('/auth/callback/google')).status, 400);
  assert.equal((await unknown.done(undefined, {})).status, 400);
  assert.equal((await unknown.done()).status, 403);
  assert.equal((await unknown.done()).status, 400);
  for (const claims of [{ aud: 'wrong-client' }, { nonce: 'wrong-nonce' }, { iss: 'https://wrong.example' }, { exp: Math.floor(clock / 1000) - 1 }]) {
    const invalidGoogle = await f.flow('google', 'google-402', { claims });
    assert.equal((await invalidGoogle.done()).status, 502);
  }
  const stale = await f.flow('github', '403');
  f.advance(300_001);
  assert.equal((await stale.done()).status, 400);
  assert.equal(sql("select count(*) from member_identities where subject in ('401','google-402','403')"), '0');
});

test('linking keeps the same UUID, rejects a taken identity, and serializes last-login checks', async t => {
  const f = await fixture(t), ownerSession = await f.login();
  const first = await f.login('github', '501', { invite: await f.invite(ownerSession, 'Link test') });
  const second = await f.login('github', '502', { invite: await f.invite(ownerSession, 'Link conflict') });
  assert.equal((await f.post('/auth/link/google', '')).status, 401);
  assert.equal((await f.post('/auth/unlink/github', first)).status, 409);
  const lostSession = await f.flow('google', 'stale-link', { link: first });
  await f.post('/auth/logout', first);
  assert.equal((await lostSession.done()).status, 401);
  const firstAgain = await f.login('github', '501', {});
  assert.equal((await (await f.flow('google', 'linked-google', { link: firstAgain })).done()).status, 302);
  assert.equal((await (await f.flow('google', 'linked-google', { link: second })).done()).status, 409);
  assert.equal(sql("select member_id from member_identities where subject='linked-google'"), memberId('Link test'));
  const google = await f.login('google', 'linked-google', {});
  assert.equal((await (await f.get('/api/me', { cookie: google })).json()).name, 'Link test');
  assert.equal((await f.post('/auth/unlink/github', firstAgain, {}, 'https://other.example')).status, 403);
  const results = await Promise.all([f.post('/auth/unlink/github', firstAgain), f.post('/auth/unlink/google', google)]);
  assert.ok(results.some(r => r.status === 303));
  assert.equal(sql("select count(*) from member_logins where display_name='Link test'"), '1');
});

test('removed member and foreign group cannot use an existing session or the other group’s invitation', async t => {
  const a = await fixture(t), b = await fixture(t, 'group-b'), leader = await a.login();
  const code = await a.invite(leader, 'Remove test');
  assert.equal((await b.get('/invite/' + code)).status, 403);
  const session = await a.login('google', 'remove-test', { invite: code });
  assert.equal((await b.get('/api/me', { cookie: session })).status, 401);
  assert.equal((await (await b.flow('google', 'remove-test')).done()).status, 403);
  sql("update members set status='removed', removed_at=now() where display_name='Remove test'");
  assert.equal((await a.get('/api/me', { cookie: session })).status, 401);
  assert.equal((await a.get('/auth/settings', { cookie: session })).status, 401);
  assert.equal((await b.pool.query('select count(*)::int as n from member_logins')).rows[0].n, 0);
  await assert.rejects(a.pool.query("select token_hash from devices"), /permission denied/);
  sql("insert into decisions (group_id,draft_mail_id,draft_id,author_agent) values ('group-b',911,'dec_911','RedStone')");
  assert.equal((await a.pool.query('select * from decisions where draft_mail_id=911')).rowCount, 0);
  assert.equal((await b.pool.query('select * from decisions where draft_mail_id=911')).rowCount, 1);
  assert.equal((await a.pool.query("update decisions set status='confirmed' where draft_mail_id=911")).rowCount, 0);
  await assert.rejects(a.pool.query("insert into members (group_id, display_name) values ('group-b','foreign')"), /row-level security/);
  await assert.rejects(a.pool.query("set role service_role"), /permission denied/);
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['member_identities', 'member_invites', 'member_logins']) {
      assert.throws(() => sql(`set role ${role}; select * from ${table}`), /permission denied/);
    }
  }
});

test('Git boards and agent credentials stay bound to the database login group', async t => {
  const a = await fixture(t), b = await fixture(t, 'group-b');
  const first = createBoardStore({pool:a.pool, groupId:'group-a'});
  const second = createBoardStore({pool:b.pool, groupId:'group-b'});
  await first.transact('main', state => ({...state, revision:1}));
  assert.equal((await second.get('main')).revision, 0);
  assert.equal((await b.pool.query("select 1 from git_board.boards where group_id='group-a'")).rowCount, 0);
  const token = 'gb_' + randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const id = pgCommand(`insert into git_board.agent_grants
    (token_hash,group_id,sponsor_id,board_id,name,scopes,expires_at)
    values ('${hash}','group-a','${owner}','main','Reviewer','{read,reply}',now()+interval '1 hour') returning id`, '-d', 'hub');
  const lookup = agentAuthenticator(a.pool, 'group-a');
  assert.deepEqual((await lookup(token)).scopes, ['read','reply']);
  assert.equal(await agentAuthenticator(b.pool, 'group-b')(token), null);
  pgCommand(`update git_board.agent_grants set revoked_at=now() where id='${id}'`, '-d', 'hub');
  assert.equal(await lookup(token), null);
});

test('web device receipt, one-time token and scoped revoke use the shared spool and provider audit ID', async t => {
  const f = await fixture(t), leader = await f.login();
  const cookie = await f.login('github', '601', { invite: await f.invite(leader, 'Device test') });
  assert.equal((await f.post('/auth/devices/issue', cookie, { platform: 'linux' }, 'https://other.example')).status, 403);
  const issue = f.post('/auth/devices/issue', cookie, { platform: 'linux', label: 'Laptop' });
  const { request, raw } = await f.spoolReceipt('issue');
  const response = await issue;
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const page = await response.text();
  assert.ok(page.includes(raw));
  assert.match(page, /curl -fsS/);
  assert.doesNotMatch(await (await f.get('/auth/devices', { cookie })).text(), new RegExp(raw));
  assert.equal(sql(`select actor_id from audit_log where target_id='${request.token_id}' and action='device.issue.request'`), 'github:601');
  assert.equal(sql(`select token_hash from devices where token_id='${request.token_id}'`), createHash('sha256').update(raw).digest('hex'));
  assert.equal((await f.post('/auth/devices/revoke', leader, { tokenId: request.token_id })).status, 404);
  const revoke = f.post('/auth/devices/revoke', cookie, { tokenId: request.token_id });
  await f.spoolReceipt('revoke');
  assert.equal((await revoke).status, 200);
  assert.equal(sql(`select status from devices where token_id='${request.token_id}'`), 'revoked');
  assert.equal(sql(`select actor_id from audit_log where target_id='${request.token_id}' and action='device.revoke.request'`), 'github:601');
  const failed = f.post('/auth/devices/issue', cookie, { platform: 'windows' });
  const { request: failedRequest } = await f.spoolReceipt('issue', false);
  const result = await failed;
  assert.equal(result.status, 503);
  const body = await result.text();
  assert.doesNotMatch(body, /mph_[A-Za-z0-9_-]{40,}/);
  assert.equal(sql("select count(*) from devices where status='revocation_pending' and member_id=" + "'" + memberId('Device test') + "'"), '1');
  assert.equal(sql(`select status from devices where token_id='${failedRequest.token_id}'`), 'revocation_pending');
  assert.equal((await f.spoolReceipt('cancel_issue', false)).request.token_id, failedRequest.token_id);
  for (let i = 0; i < 3; i++) {
    const pending = f.post('/auth/devices/issue', cookie, { platform: 'linux' });
    await f.spoolReceipt('issue');
    assert.equal((await pending).status, 201);
  }
  assert.equal((await f.post('/auth/devices/issue', cookie, { platform: 'linux' })).status, 429);
});

test('Discord still uses the legacy callback URI and can be enrolled from an invite', async t => {
  const f = await fixture(t), leader = await f.login();
  const member = await f.login('discord', '200000000000000048', { invite: await f.invite(leader, 'Discord attendee') });
  assert.equal((await (await f.get('/api/me', { cookie: member })).json()).name, 'Discord attendee');
  assert.equal(sql("select provider from member_logins where display_name='Discord attendee'"), 'discord');
  assert.equal(sql("select count(*) from discord_links where discord_user_id='200000000000000048' and status='active'"), '1');
  assert.doesNotMatch(await (await f.get('/auth/settings', { cookie: member })).text(), /綁定 Discord 後，可選擇加收私訊/);
});

test('failure to persist the web issuance audit cancels an already applied token without revealing it', async t => {
  const f = await fixture(t), leader = await f.login();
  const cookie = await f.login('github', '701', { invite: await f.invite(leader, 'Audit fallback') });
  sql(`create function test_reject_issue_audit() returns trigger language plpgsql as $$
    begin
      if new.action = 'device.issue.applied' and new.actor_id = 'github:701' then
        raise exception 'test rejects applied audit';
      end if;
      return new;
    end $$;
    create trigger test_reject_issue_audit before insert on audit_log for each row execute function test_reject_issue_audit();`);
  t.after(() => sql('drop trigger test_reject_issue_audit on audit_log; drop function test_reject_issue_audit();'));
  const response = f.post('/auth/devices/issue', cookie, { platform: 'linux' });
  const { request, raw } = await f.spoolReceipt('issue');
  const result = await response;
  assert.equal(result.status, 503);
  assert.ok(!(await result.text()).includes(raw));
  assert.equal(sql(`select status from devices where token_id='${request.token_id}'`), 'revocation_pending');
  assert.equal((await f.spoolReceipt('cancel_issue', false)).request.token_id, request.token_id);
});
