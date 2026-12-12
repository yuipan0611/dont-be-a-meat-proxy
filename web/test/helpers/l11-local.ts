import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { createApp } from '../../src/server.ts';
import { createData } from '../../src/data.ts';
import { createChat } from '../../src/chat/service.ts';
import { createAccountStore } from '../../src/auth/store.ts';
import { createProjectManagement, projectAssistantStore } from '../../src/pm/service.ts';
import { createProjectStore } from '../../src/pm/store.ts';
import { createAssistant, createReadOnlyTools, projectAssistantInstructions, MODEL } from '../../../project-management/assistant.ts';
import { createGatewayBudget } from '../../../project-management/budget.ts';
import { createDecisionMailWriter } from '../../../project-management/decision-mail.ts';
import { createDecisionStore } from '../../../project-management/decision-store.ts';
import { createMailClient } from '../../../client/mail-client.mts';
import { createGateway } from '../../../ops/llm-gateway/gateway.mjs';
import { createGatewayClient } from '../../../ops/llm-gateway/client.mjs';
import { createRequestBudget } from '../../../ops/llm-gateway/request-budget.mjs';

const root = resolve(import.meta.dirname, '../../..');
const image = 'pgvector/pgvector:pg18@sha256:38681dc6eaf55308e2a4c6de392d131652dcfac70e1263e35cd9b5ea3fe39782';
export const groupId = 'group-a';
export const demoOwnerId = '00000000-0000-4000-8000-0000000000a1';
export const demoMemberId = '00000000-0000-4000-8000-0000000000a2';
const projectKey = '/data/projects/' + groupId;
const guildId = '100000000000000001';
const json = file => readFile(file, 'utf8').then(JSON.parse);
const role = group => 'hub_web_' + createHash('sha256').update(group).digest('hex').slice(0, 40);

async function listen(server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}
function close(server) {
  return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}

export async function localWorkspace(t, { architecture = false, dataNow }: { architecture?: boolean, dataNow?: () => number } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'nekonode-l11-fixture-'));
  const name = 'nekonode-l11-' + randomBytes(5).toString('hex');
  const privateDir = join(dir, 'private');
  const policyDir = join(dir, 'policy');
  await mkdir(policyDir, { mode: 0o700 });
  await writeFile(join(policyDir, 'validator-allowlist.json'), '{"entries":[]}', { mode: 0o600 });
  const portProbe = createServer();
  const mailPort = await listen(portProbe);
  await close(portProbe);
  const env = { ...process.env, HUB_PRIVATE_DIR: privateDir, HUB_VALIDATOR_POLICY_DIR: policyDir,
    HUB_GROUP_ID: groupId, HUB_MAIL_PORT: String(mailPort), HUB_OPS_UID: String(process.getuid()), HUB_OPS_GID: String(process.getgid()),
    HUB_VALIDATOR_IMAGE: 'nekonode-l11-validator:local',
    HUB_VALIDATOR_PLATFORM: process.arch === 'arm64' ? 'linux/arm64' : 'linux/amd64' };
  function run(command: string, args: string[], input?: string | Buffer) {
    const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout: 170_000, input });
    if (result.status !== 0) throw new Error(`Local fixture command failed (${command} ${args[0]}, status ${result.status}): ${result.stderr?.trim().split('\n').at(-1) ?? ''}`);
    return result.stdout.trim();
  }
  const compose = (...args) => run('docker', ['compose', '-p', name, '-f', 'deploy/compose.yaml',
    '-f', 'deploy/validator/compose.validator.yaml', ...args]);
  const resources = [];
  t.after(async () => {
    for (const stop of resources.reverse()) await stop();
    try { compose('down', '-v', '--remove-orphans'); }
    finally {
      spawnSync('docker', ['rm', '-f', name + '-pg'], { stdio: 'ignore' });
      await rm(dir, { force: true, recursive: true });
    }
  });

  const password = randomBytes(32).toString('hex');
  run('docker', ['run', '-d', '--rm', '--name', name + '-pg', '-e', 'POSTGRES_PASSWORD=' + password,
    '-p', '127.0.0.1::5432', image]);
  for (let i = 0; ; i++) {
    if (spawnSync('docker', ['exec', name + '-pg', 'pg_isready', '-h', '127.0.0.1'], { stdio: 'ignore' }).status === 0) break;
    if (i > 80) throw new Error('Fixture Postgres failed to start');
    await delay(250);
  }
  const dbPort = Number(run('docker', ['port', name + '-pg', '5432/tcp']).split(':').at(-1));
  const sql = (text, database = 'hub') => run('docker', ['exec', '-i', name + '-pg', 'psql', '-AtqX', '-U', 'postgres',
    '-d', database, '-v', 'ON_ERROR_STOP=1'], text);
  sql('create database hub;', 'postgres');
  const migrations = join(root, 'supabase/migrations');
  for (const file of (await readdir(migrations)).sort()) sql(await readFile(join(migrations, file)));
  sql(await readFile(join(root, 'supabase/seed.sql')));
  sql(`insert into groups (id,display_name,project_key,mail_hostname)
    values ('group-b','Fixture B','/data/projects/group-b','group-b.example');
    insert into members (id,group_id,display_name) values
      ('${demoMemberId}','group-a','陳書妍'),('00000000-0000-4000-8000-0000000000b3','group-b','Other');
    insert into member_identities (member_id,group_id,provider,subject,linked_via)
      values ('${demoOwnerId}','group-a','github','42','settings'),
             ('${demoMemberId}','group-a','github','43','settings'),
             ('00000000-0000-4000-8000-0000000000b3','group-b','github','44','settings');
    update members set display_name='林以安' where id='${demoOwnerId}';
    update members set display_name='陳書妍' where id='${demoMemberId}';
    update devices set member_id='${demoMemberId}' where token_id='tok_fakewin01';
    create role "${role('group-a')}" login password '${password}';
    create role "${role('group-b')}" login password '${password}';
    grant hub_web to "${role('group-a')}", "${role('group-b')}";`);
  const poolFor = group => {
    const connection = new pg.Pool({ host: '127.0.0.1', port: dbPort, database: 'hub',
      user: role(group), password, max: 3 });
    resources.push(() => connection.end());
    return connection;
  };
  const pool = poolFor(groupId);

  run('python3', ['ops/init-secrets', '--state-dir', privateDir]);
  compose('build', 'validator');
  compose('up', '-d', '--wait', '--wait-timeout', '100', 'mail-a', 'validator');
  const mailUrl = 'http://127.0.0.1:' + mailPort + '/mcp/';
  run('python3', ['ops/bootstrap', '--state-dir', privateDir, '--url', mailUrl]);
  const { upstream: token } = await json(join(privateDir, 'tokens.json'));
  const writer = await createDecisionMailWriter({ url: mailUrl, token, projectKey,
    senderFile: join(privateDir, 'hubbot.sender.json') });
  const sender = await json(join(privateDir, 'windows.sender.json'));
  const agent = createMailClient({ url: mailUrl, token, ...sender });
  const mailConfig = { url: mailUrl, token, projectKey, agentName: 'HubGuide', groupId };
  const board = architecture ? await json(join(root, 'web/.generated/architecture.json')) : {
    nodes: [], atlas: { services: [], flows: [] }, edges: [], symbols: {},
  };
  const map = { ...board, project: '課堂協作工具', description: '整理 AI 協作的交接、決策與下一步。', repo: 'example/class-work' };
  const items = [
    { kind: 'handoff', subject: '裝置設定流程已完成', summary: '下一步是驗證 Windows 的安裝流程。', text: '裝置設定已完成。接下來請在 Windows 驗證安裝與收件。' },
    { kind: 'handoff', subject: '登入頁草稿已交接', summary: '桌面與手機版皆可開啟。', text: '已交接登入頁草稿與假 GitHub 驗證流程。' },
    { kind: 'decision', subject: '採用同一份專案資料', summary: '網頁和 Discord 共用 Agent Mail 與 Postgres。', text: '確認網頁與 Discord 使用同一個 Agent Mail 專案與 Postgres 組別。' },
  ];
  const receipts = [];
  for (const item of items) receipts.push(await agent.sendItem({ ...item, intent: 'question',
    sourceSession: 'local-l11-fixture', to: ['BlueLake'] }));
  const [handoff, , draft] = receipts;
  const store = createProjectStore({ pool, groupId, guildId });
  const data = createData({ map, mailConfig, now: dataNow, fetchImpl: async () => Response.json([]) });
  const decisions = createDecisionStore({ pool, groupId });
  const accounts = createAccountStore({ pool, groupId, guildId, discordPreferences: true });
  const assistantStore = projectAssistantStore({ groupId, data, decisions });
  let invocations = 0;
  const gatewayKey = randomBytes(24).toString('hex');
  const ledger = createRequestBudget({ file: join(dir, 'quota.json'), dailyLimit: 2 });
  const gateway = createGateway({ budget: ledger, clientKeys: { [gatewayKey]: 'bot' }, models: [MODEL],
    gemini: { async generate(request) {
      invocations++;
      if (invocations === 1) return { text: JSON.stringify({ text: '', tool_calls: [{ name: 'recent_items', arguments: { limit: 5 } }] }) };
      const result = request.chat.messages.find(m => m.role === 'tool');
      assert.match(result.content, /裝置設定流程已完成/);
      assert.doesNotMatch(result.content, /驗證 Windows 安裝步驟/);
      return { text: JSON.stringify({ text: `下一步是驗證 Windows 的安裝流程 #${handoff.messageId}。`, tool_calls: [] }) };
    } },
  });
  const gatewayServer = createServer(gateway.handle);
  const gatewayPort = await listen(gatewayServer);
  resources.push(() => close(gatewayServer));
  const llm = createGatewayClient({ baseUrl: 'http://127.0.0.1:' + gatewayPort, key: gatewayKey });
  const assistant = createAssistant({ llm, system: projectAssistantInstructions,
    tools: createReadOnlyTools({ store: assistantStore, mail: createMailClient(mailConfig), handoffsAndDecisionsOnly: true }),
    budget: createGatewayBudget({ store: assistantStore, clock: { nowMs: Date.now } }),
  });
  let failDecision = false, failTask = false, failChat = false, lastTaskReceipt;
  const webWriter = { ...writer, async sendItem(item) {
    const receipt = await writer.sendItem(item);
    if (failTask && item.kind === 'task') {
      lastTaskReceipt = receipt.messageId;
      throw new Error('Injected loss of a saved task receipt');
    }
    if (failChat && item.sourceSession.startsWith('web-chat:')) throw new Error('Injected loss of a saved chat receipt');
    return receipt;
  }, async sendDecision(message) {
    if (failDecision) throw new Error('Injected temporary Mail outage');
    return writer.sendDecision(message);
  } };
  const pm = {
    ...createProjectManagement({ groupId, map, store, data, decisions, writer: webWriter, assistant }),
    ...createChat({ groupId, pool, data, writer: webWriter }),
  };
  await pm.syncMail();
  const probe = createServer();
  const port = await listen(probe);
  await close(probe);
  const origin = 'http://127.0.0.1:' + port;
  const app = createApp({ groupId, origin, map, data, pm, accounts,
    providerConfig: Object.fromEntries(['discord', 'github', 'google'].map(provider =>
      [provider, { clientId: 'fixture-' + provider, clientSecret: 'fixture-' + provider }])),
    fetchImpl: async (url, options) => url.endsWith('/user')
      ? Response.json({ id: Number(options.headers.Authorization.replace('Bearer ', '')), login: 'fixture-user' })
      : Response.json({ access_token: options.body.get('code') }),
  });
  await listen(app, port);
  resources.push(() => close(app));
  return { origin, sql, pool, poolFor, pm, decisions, writer, accounts, mailConfig, agent, handoff, draft,
    failChat(value) { failChat = value; },
    failDecision(value) { failDecision = value; }, failTask(value) { failTask = value; }, lastTaskReceipt: () => lastTaskReceipt, invocations: () => invocations };
}

export async function loginFixture(origin, code = 42) {
  const get = (path: string, opts?: RequestInit) => fetch(origin + path, { redirect: 'manual', ...opts });
  const response = await get('/auth/login/github');
  const state = new URL(response.headers.get('location')).searchParams.get('state');
  const callback = await get(`/auth/callback/github?state=${state}&code=${code}`, { headers: { cookie: 'hub_oauth=' + state } });
  assert.equal(callback.status, 302);
  const cookie = callback.headers.getSetCookie().find(val => val.startsWith('hub_session=')).split(';')[0];
  return (path: string, fields?: Record<string, string>) => get(path, fields === undefined ? { headers: { cookie } } :
    { method: 'POST', headers: { cookie, origin }, body: new URLSearchParams(fields) });
}
