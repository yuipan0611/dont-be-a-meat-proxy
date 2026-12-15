import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.ts';

const origin = 'https://project.example';
const groupId = 'group-a';
const map = { name: 'Fixture project', description: 'Coordinate work', nodes: [] };
const owner = { identity_id: 'test-login', member_id: 'test-member', group_id: groupId,
  display_name: 'Owner', role: 'owner', provider: 'github', subject: '42' };

async function fixture(t, overrides = {}) {
  const member = { ...owner };
  const calls = [];
  const pm = new Proxy(overrides, { get(target, key) {
    return target[key] ?? (async (...args) => { calls.push([key, ...args]); return {}; });
  } });
  const server = createApp({ groupId, origin, map, pm,
    accounts: { login: async () => member, session: async () => member },
    providerConfig: Object.fromEntries(['github', 'google', 'discord'].map(provider =>
      [provider, { clientId: 'test-id', clientSecret: 'test-secret' }])),
    fetchImpl: async url => Response.json(url.endsWith('/user') ? { id: 42, login: 'test-user' } : { access_token: 'test-access' }),
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const request = (path: string, options?: RequestInit) => fetch(base + path, { redirect: 'manual', ...options });
  async function login() {
    const start = await request('/auth/login/github');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const callback = await request('/auth/callback/github?code=fiction&state=' + state,
      { headers: { cookie: 'hub_oauth=' + state } });
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/');
    const cookie = callback.headers.getSetCookie().find(c => c.startsWith('hub_session=')).split(';')[0];
    return (path: string, opts: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {}) => request(path, { ...opts, headers: { cookie, ...opts.headers } });
  }
  return { request, login, calls, member };
}

const post = (body, source = origin) =>
  ({ method: 'POST', headers: { origin: source }, body: new URLSearchParams(body) });

test('public login links to each configured provider, invitations and the privacy policy', async t => {
  const { request } = await fixture(t);
  const response = await request('/login');
  assert.equal(response.status, 200);
  const body = await response.text();
  for (const provider of ['discord', 'github', 'google']) assert.match(body, new RegExp('/auth/login/' + provider));
  assert.match(body, /有邀請連結/);
  assert.match(body, /href="\/privacy"/);
  assert.match(body, /nekonode-app-icon\.svg/);
  assert.equal((await request('/favicon.ico')).status, 200);
});

test('signed-in Hub members still land on their own dashboard', async t => {
  const { login } = await fixture(t, {
    dashboard: async () => ({ project: 'Member workspace', unread: 0, description: 'Fixture',
      mine: [], decisions: [], handoffs: [], inProgress: [], recent: [] }),
  });
  const request = await login();
  const home = await request('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Member workspace/);
  assert.equal((await request('/welcome')).headers.get('location'), 'https://pawprint-board.vercel.app/');
});

test('dashboard, tasks, decisions, assistant, notifications and whiteboard require a session', async t => {
  const { request } = await fixture(t);
  for (const route of ['/tasks', '/decisions', '/status', '/notifications', '/architecture']) {
    assert.equal((await request(route)).headers.get('location'), '/login');
  }
  for (const route of ['/api/pm/dashboard', '/api/pm/tasks', '/api/pm/decisions', '/api/pm/notifications']) {
    assert.equal((await request(route)).status, 401);
  }
  assert.equal((await request('/api/pm/tasks', post({ title: 'Example' }))).status, 401);
});

test('mutations recheck group and origin and rate-limit per member', async t => {
  const { login, member, calls } = await fixture(t);
  const request = await login();
  assert.equal((await request('/api/pm/tasks', post({ title: 'Example' }, 'https://other.example'))).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await request('/api/pm/tasks', post({ title: 'Example' }))).status, 201);
  assert.equal(calls[0][0], 'createTask');
  member.group_id = 'group-b';
  assert.equal((await request('/api/pm/tasks', post({ title: 'Example' }))).status, 401);
  assert.equal(calls.length, 1);
  member.group_id = groupId;
  const restored = await login();
  for (let i = 0; i < 60; i++) await restored('/api/pm/tasks', post({ title: 'Example' }));
  assert.equal((await restored('/api/pm/tasks', post({ title: 'Example' }))).status, 429);
});

test('task update and notification receipt routes dispatch validated member-scoped requests', async t => {
  const { login, calls } = await fixture(t);
  const request = await login();
  assert.equal((await request('/api/pm/tasks/00000000-0000-4000-8000-000000000001',
    post({ status: 'doing' }))).status, 200);
  assert.equal(calls[0][0], 'changeTask');
  assert.equal(calls[0][1].member_id, owner.member_id);
  assert.equal((await request('/api/pm/notifications/read', post({ key: 'handoff:101' }))).status, 200);
  assert.equal(calls[1][0], 'markRead');
});

test('chat APIs require a bound login and use the project write checks', async t => {
  const { request, login, calls, member } = await fixture(t);
  const thread = '/api/pm/chat/thread?peer=RedStone';
  const send = '/api/pm/chat/send';
  const body = { peer: 'RedStone', text: '你好', client_id: 'd4567a01-1020-4030-8050-123456789012' };
  assert.equal((await request('/api/pm/chat')).status, 401);
  assert.equal((await request(thread)).status, 401);
  assert.equal((await request(send, post(body))).status, 401);

  const authed = await login();
  assert.equal((await authed('/api/pm/chat')).status, 200);
  assert.equal((await authed(thread)).status, 200);
  assert.equal(calls[1][0], 'thread');
  assert.equal(calls[1][2], 'RedStone');
  assert.equal((await authed(thread + '&group_id=group-b')).status, 403);
  assert.equal((await authed(send, post({ ...body, group_id: 'group-b' }))).status, 403);
  assert.equal((await authed(send, post(body, 'https://other.example'))).status, 403);
  const oversized = await authed(send, post({ ...body, text: '文'.repeat(6000) }));
  assert.equal(oversized.status, 400);
  assert.equal((await oversized.json()).code, 'too_long');
  assert.equal((await authed(send, post(body))).status, 201);
  assert.equal(calls[2][0], 'send');
  assert.equal(calls[2][1].member_id, owner.member_id);
  assert.equal(calls[2][2].get('client_id'), body.client_id);
  for (let i = 0; i < 58; i++) await authed(send, post(body));
  const limited = await authed(send, post(body));
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, 'rate_limited');
  member.group_id = 'group-b';
  assert.equal((await authed(thread)).status, 401);
});
