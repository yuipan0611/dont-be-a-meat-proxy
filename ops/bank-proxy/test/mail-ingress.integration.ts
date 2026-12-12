import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createMailClient } from '../../../client/mail-client.mts';
import { mailBinAvailable, startLocalMail } from '../../../client/test/helpers/local-mail-server.mts';
import { createMailIngress } from '../mail-ingress.ts';
import { createPgRegistry } from '../registry-pg.mjs';

const groupId = 'group-a';
const projectKey = '/data/projects/' + groupId;
const migrations = new URL('../../../supabase/migrations/', import.meta.url);
const token = () => randomBytes(32).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');

async function database(t, alice, bob, other) {
  const name = 'mail-iam-' + randomBytes(5).toString('hex');
  const password = token();
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  docker('run', '-d', '--rm', '--name', name, '-e', 'POSTGRES_PASSWORD=' + password,
    '-p', '127.0.0.1::5432', process.env.MAIL_IAM_TEST_PG_IMAGE || 'postgres:17');
  t.after(() => spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' }));
  for (let attempts = 0; ; attempts++) {
    if (spawnSync('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1'], { stdio: 'ignore' }).status === 0) break;
    if (attempts >= 40) throw new Error('Test PostgreSQL did not become ready');
    await delay(250);
  }
  const port = Number(docker('port', name, '5432/tcp').split(':').at(-1));
  const sql = input => execFileSync('docker', ['exec', '-i', name, 'psql', '-XqAt', '-U', 'postgres',
    '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  for (const file of ['20261117000000_compat_supabase_roles.sql', '20261117000100_hub_core_tables.sql',
    '20261117000200_hub_rls_and_grants.sql']) {
    sql(await readFile(new URL(file, migrations), 'utf8'));
  }
  sql(`
    create role test_mail login password '${password}';
    grant service_role to test_mail;
    insert into groups (id, display_name, project_key, mail_hostname)
      values ('group-a','Test','/data/projects/group-a','a.example.test'),
             ('group-b','Other','/data/projects/group-b','b.example.test');
    insert into members (id, group_id, display_name) values
      ('00000000-0000-4000-8000-000000000001','group-a','Alice'),
      ('00000000-0000-4000-8000-000000000002','group-a','Bob'),
      ('00000000-0000-4000-8000-000000000003','group-b','Other');
    insert into devices (member_id, group_id, label, platform, token_id, token_prefix, token_hash, allowed_agents) values
      ('00000000-0000-4000-8000-000000000001','group-a','Mac','macos','tok_alice0001','synthetic',
        '${hash(alice)}', array['BlueLake']),
      ('00000000-0000-4000-8000-000000000002','group-a','PC','windows','tok_bbbbbbbb','synthetic',
        '${hash(bob)}', array['RedStone']),
      ('00000000-0000-4000-8000-000000000003','group-b','Mac','macos','tok_other0001','synthetic',
        '${hash(other)}', array['BlueLake']);
  `);
  const registry = createPgRegistry({ host: '127.0.0.1', port, user: 'test_mail', password, database: 'postgres', groupId });
  t.after(() => registry.end());
  return { registry, sql };
}

test('native Mail operations are scoped to the device and independent member in PostgreSQL', {
  skip: !(await mailBinAvailable()) && 'provide the native Mail test server using MAIL_BIN or MAIL_TEST_URL',
}, async t => {
  const alice = token(), bob = token(), other = token();
  const { registry, sql } = await database(t, alice, bob, other);
  assert.deepEqual((await registry.lookupMail(hash(alice))).agents, ['BlueLake']);
  const mail = await startLocalMail();
  t.after(() => mail.stop());
  const admin = createMailClient({ url: mail.url, token: mail.token, projectKey, agentName: 'TestAdmin' });
  await admin.callTool('ensure_project', { human_key: projectKey });
  let forwarded = 0;
  const handler = createMailIngress({ groupId, registry, upstreamUrl: mail.url, upstreamKey: mail.token,
    fetchImpl: (...args) => { forwarded++; return fetch(...args); },
  });
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/mcp/';
  const client = (device, agentName, senderToken?) => createMailClient({ url, token: device, projectKey, agentName, senderToken });
  const register = (device, name) => client(device, name).callTool('register_agent', {
    project_key: projectKey, name, program: 'mail-iam-test', model: 'test',
  });
  const sendItem = {
    to: ['RedStone'], subject: 'IAM fixture', kind: 'handoff', intent: 'question',
    sourceSession: 'fixture', summary: 'fixture', text: 'Synthetic handoff',
  };
  const denied = error => error.code === 'E-AUTH';

  const a = await register(alice, 'BlueLake');
  const b = await register(bob, 'RedStone');
  for (const name of ['BlueLake', 'RedStone']) {
    await admin.callTool('set_contact_policy', { project_key: projectKey, agent_name: name, policy: 'open' });
  }
  const left = client(alice, 'BlueLake', a.registration_token);
  const right = client(bob, 'RedStone', b.registration_token);
  const first = await left.sendItem(sendItem);
  assert.equal((await right.readMessage(first.messageId)).message.from, 'BlueLake');
  assert.equal((await right.markRead(first.messageId)).acknowledged, true);
  const reply = await right.sendItem({ ...sendItem, to: ['BlueLake'], threadId: first.threadId });
  assert.equal((await left.readMessage(reply.messageId)).message.thread_id, first.threadId);
  const internal = await admin.callTool('register_agent', {
    project_key: projectKey, name: 'GreenHill', program: 'mail-iam-test', model: 'test',
  });
  const service = createMailClient({ url: mail.url, token: mail.token, projectKey, agentName: 'GreenHill',
    senderToken: internal.registration_token });
  const personal = await service.sendItem(sendItem);
  assert.equal((await right.readMessage(personal.messageId)).message.from, 'GreenHill');
  await assert.rejects(left.readMessage(personal.messageId), denied);

  const direct = (device, request, headers = {}) => fetch(url, { method: 'POST',
    headers: { authorization: 'Bearer ' + device, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(request),
  });
  const initialize = device => direct(device, { jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1' }, capabilities: {} },
  });
  const started = await initialize(alice);
  assert.equal(started.status, 200);
  const session = started.headers.get('mcp-session-id');
  assert.ok(session);
  const rpc = (name, args, device = alice) => direct(device, {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: { project_key: projectKey, ...args } },
  }, { 'mcp-session-id': session });

  const before = forwarded;
  assert.equal((await rpc('register_agent', { name: 'RedStone' })).status, 403);
  assert.equal((await rpc('send_message', { sender_name: 'RedStone' })).status, 403);
  assert.equal((await rpc('send_message', { sender_name: 'BlueLake', topic: 'control',
    body_md: JSON.stringify({ v: 1, agent: 'BlueLake', event_type: 'auto.on', recipient_agent: 'RedStone' }) })).status, 403);
  assert.equal((await rpc('send_message', { sender_name: 'BlueLake', topic: 'control',
    body_md: JSON.stringify({ v: 1, agent: 'BlueLake', event_type: 'auto.on', recipient_agent: 'BlueLake' }) })).status, 403);
  assert.equal((await rpc('fetch_inbox', { agent_name: 'RedStone' })).status, 403);
  assert.equal((await rpc('fetch_inbox', { agent_name: 'BlueLake' }, bob)).status, 403);
  assert.equal((await initialize(other)).status, 401);
  const otherRoute = await fetch(new URL('/mail-ui', url), { headers: { authorization: 'Bearer ' + alice } });
  assert.equal(otherRoute.status, 404);
  assert.equal(forwarded, before);

  sql("update devices set allowed_agents=array['RedStone','bluelake'] where token_id='tok_bbbbbbbb'");
  await assert.rejects(left.sendItem(sendItem), denied);
  sql("update devices set allowed_agents=array['RedStone'] where token_id='tok_bbbbbbbb'");
  assert.equal((await left.sendItem(sendItem)).status, 'saved');
  sql("update devices set allowed_agents=array['BlueLake',null] where token_id='tok_alice0001'");
  assert.equal((await rpc('register_agent', { name: null })).status, 403);
  sql("update devices set status='revocation_pending', revocation_requested_at=now() where token_id='tok_alice0001'");
  await assert.rejects(left.sendItem(sendItem), denied);
});
