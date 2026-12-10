import { createTeamStore } from './teams/store.mjs';
import { createChatInboxStore } from './chat-inbox/store.ts';
import { createGitBoard } from '../git-board/server.mjs';
import { agentAuthenticator } from './git-board-agents.mjs';
import { access, lstat, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { createApp } from './server.mjs';
import { fileURLToPath } from 'node:url';
import { loadGroupMap,validGroup } from './group-map.mjs';
import { createAssistant, createReadOnlyTools, MODEL, projectAssistantInstructions } from '../../project-management/assistant.mjs';
import { createGatewayBudget } from '../../project-management/budget.mjs';
import { createDecisionMailWriter } from '../../project-management/decision-mail.mjs';
import { createDecisionStore } from '../../project-management/decision-store.mjs';
import { createGitHubClient } from '../../project-management/github.mjs';
import { createMailClient } from '../../client/mail-client.mjs';
import { createGatewayClient } from '../../ops/llm-gateway/client.mjs';
import { createProjectManagement, projectAssistantStore } from './pm/service.mjs';
import { createProjectStore } from './pm/store.mjs';
import { createData } from './data.mjs';
import { createChat } from './chat/service.mjs';
import { createAccountStore } from './auth/store.mjs';
import { createDeviceAccess } from '../../client/device-access.mjs';
import { createDeviceStore } from '../../client/device-store.mjs';
import { createSpoolApplier } from '../../client/token-applier.mjs';
const required = k => { if(!process.env[k]) throw new Error(`missing ${k}`); return process.env[k]; };
const secret = async k => (await readFile(required(k),'utf8')).trim();
const groupId=required('WEB_GROUP_ID');
const projectKey=required('MAIL_PROJECT_KEY');
if(!validGroup(groupId)||projectKey!==`/data/projects/${groupId}`)throw Error('Group / Mail project mismatch');
const map=await loadGroupMap(required('WEB_MAP_FILE'),groupId,{
  bundled:async()=>JSON.parse(await readFile(new URL('../.generated/architecture.json',import.meta.url),'utf8')),
});
const origin=required('WEB_ORIGIN');
if (new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) throw new Error('WEB_ORIGIN must be an HTTPS origin without trailing slash');
if (!/^[\w.-]+\/[\w.-]+$/.test(map.repo)) throw new Error('invalid configured repo');
const guildId = required('DISCORD_GUILD_ID');
if (!/^[0-9]{17,20}$/.test(guildId)) throw new Error('invalid DISCORD_GUILD_ID');

const providerConfig = {
  discord: { clientId: required('DISCORD_APPLICATION_ID'), clientSecret: await secret('DISCORD_CLIENT_SECRET_FILE') },
};
for (const provider of ['github', 'google']) {
  const prefix = provider.toUpperCase() + '_OAUTH';
  const clientId = process.env[prefix + '_CLIENT_ID'];
  if (clientId) providerConfig[provider] = { clientId, clientSecret: await secret(prefix + '_CLIENT_SECRET_FILE') };
}
if (Object.values(providerConfig).some(config => !config.clientSecret)) throw new Error('empty OAuth client secret');

const spool = required('TOKEN_SPOOL_DIR');
const spoolOwner = await lstat(spool);
if (!spoolOwner.isDirectory() || spoolOwner.uid !== process.getuid() || (spoolOwner.mode & 0o777) !== 0o700) {
  throw new Error('TOKEN_SPOOL_DIR must be owned by the web UID and mode 0700');
}
await access(spool, constants.R_OK | constants.W_OK | constants.X_OK);

const user = 'hub_web_' + createHash('sha256').update(groupId).digest('hex').slice(0, 40);
const pool = new pg.Pool({
  host: required('HUB_PG_HOST'), database: 'hub', user, password: await secret('HUB_PG_PASSWORD_FILE'),
  max: 3, connectionTimeoutMillis: 5000, statement_timeout: 8000,
});
pool.on('error', () => process.stderr.write('web database connection error\n'));
const tokenText = await secret('MAIL_TOKEN_FILE');
const token = tokenText.match(/^HTTP_BEARER_TOKEN=([A-Za-z0-9_-]{32,128})$/m)?.[1] ?? tokenText;
const mailConfig = { url: required('MAIL_URL'), token, projectKey, agentName: 'HubGuide', groupId };
const githubToken = process.env.GITHUB_TOKEN_FILE ? await secret('GITHUB_TOKEN_FILE').catch(() => '') : '';
const data = createData({ map, mailConfig, githubToken });
const policy = process.env.DECISION_POLICY || 's1';
const writer = await createDecisionMailWriter({
  url: required('MAIL_WRITER_URL'), senderFile: required('MAIL_WRITER_SENDER_FILE'),
  projectKey, token, timeoutMs: 5000,
});
const reader = createMailClient({ ...mailConfig, timeoutMs: 5000 });
const gateway = createGatewayClient({
  baseUrl: required('LLM_GATEWAY_URL'), key: await secret('LLM_GATEWAY_KEY_FILE'), timeoutMs: 45_000,
});
const github = createGitHubClient({ token: () => githubToken || null, defaultRepo: map.repo,
  fetch: (url, options) => fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000) }),
});
try {
  const group = await pool.query('select id from public.groups where id = $1', [groupId]);
  if (!group.rowCount) throw new Error();
} catch {
  await pool.end();
  throw new Error('web database group unavailable, check migration and web-init');
}
const accounts = createAccountStore({ pool, groupId, guildId, discordPreferences: true });
const store = createProjectStore({ pool, groupId, guildId });
const decisions = createDecisionStore({ pool, groupId, policy });
const assistantStore = projectAssistantStore({ groupId, data, decisions });
const clock = { nowMs: Date.now };
const assistant = createAssistant({ llm: gateway, model: process.env.LLM_MODEL || MODEL,
  system: projectAssistantInstructions, budget: createGatewayBudget({ store: assistantStore, clock }),
  tools: createReadOnlyTools({ store: assistantStore, mail: reader, handoffsAndDecisionsOnly: true }),
});
const pm = {
  ...createProjectManagement({ groupId, map, store, data, decisions, writer, github,
    assistant, policy, issueEnabled: Boolean(githubToken) }),
  ...createChat({ groupId, pool, data, writer }),
};
const devices = createDeviceAccess({
  store: createDeviceStore({ pool, groupId, actorType: 'member' }),
  applier: createSpoolApplier({ dir: spool, groupId }),
  hubUrl: origin, actorType: 'member',
  log: record => process.stderr.write(JSON.stringify(record) + '\n'),
});
// 自架 draw.io 的靜態檔目錄（正式機以唯讀掛載）；沒有安裝時 /drawio/ 回 404，白板按鈕會提示尚未安裝。
const drawioDir = process.env.HUB_DRAWIO_DIR || fileURLToPath(new URL('../.generated/drawio', import.meta.url));
const gitBoard = createGitBoard({ pool, groupId, origin, demo: false, authenticateAgent: agentAuthenticator(pool, groupId) });
const pawprintPool = process.env.PAWPRINT_TEAMS === '1' ? new pg.Pool({
  host: required('HUB_PG_HOST'), database: 'hub', user: 'hub_pawprint_workbench',
  password: await secret('PAWPRINT_TEAMS_DB_PASSWORD_FILE'), max: 4, connectionTimeoutMillis: 5000, statement_timeout: 8000,
}) : null;
pawprintPool?.on('error', () => process.stderr.write('Pawprint database connection error\n'));
if (pawprintPool) {
  try {
    await pawprintPool.query('select id from pawprint_team.session_account($1)', ['']);
  } catch {
    await Promise.all([pawprintPool.end(), pool.end()]);
    throw new Error('Pawprint database unavailable. Check migration and dedicated database role.');
  }
}
const teams = pawprintPool ? createTeamStore(pawprintPool) : null;
// 聊天收件匣（Discord／LINE 過濾後導入白板）。資料表由 20261211000000_chat_inbox.sql 建立。
const chatInbox = pawprintPool && process.env.CHAT_INBOX === '1' ? createChatInboxStore(pawprintPool) : null;
const server = createApp({ gitBoard, teams, chatInbox, data, accounts, devices, map, pm, groupId, origin, providerConfig, drawioDir });
const syncMail = () => pm.syncMail().catch(() => process.stderr.write('web Mail index temporarily unavailable\n'));
const interval = setInterval(syncMail, 15_000);
void syncMail();
server.listen(8080, '0.0.0.0', () => console.log('project guide listening on 8080'));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  clearInterval(interval);
  server.close(async () => { await Promise.all([pool.end(), pawprintPool?.end()]); process.exit(0); });
});
