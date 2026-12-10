// main.ts — entry point. `run` | `once` | `register-commands` | `check-config`.
// Secrets are read from FILES (Compose secrets); none is accepted from argv or printed.

import { readFile } from 'node:fs/promises';
import { createGatewayClient } from '../../ops/llm-gateway/client.mjs';
import { createMailClient } from '../../client/mail-client.mjs';
import { createPool, createPgStore } from './store-pg.ts';
import { createBridge, createMailReader } from './bridge.ts';
import { createDelivery } from './deliver.ts';
import { createGatewayBudget } from './budget.ts';
import { createAssistant, createReadOnlyTools, discordAssistantInstructions, MODEL } from './assistant.ts';
import { createConnect } from './connect.ts';
import { createDecisionsManager } from './decisions.ts';
import { createDecisionMailWriter } from './decision-mail.ts';
import { createGitHubClient } from './github.ts';
import { createTaskService } from './task.ts';
import { createStageSync } from './stage-sync.ts';
import { createRouter } from './router.ts';
import { createPgTeamStore } from './store-teams.ts';
import { createTeamsService } from './teams.ts';
import { createTeamEventsDelivery } from './team-events.ts';
import { createSpoolApplier } from './token-applier.ts';
import { createPgChatStore } from './chat-inbox/store-chat.ts';
import { createChatWorker, DEFAULT_CHAT_WORKER } from './chat-inbox/worker.ts';
import { createDiscordSource } from './chat-inbox/discord-source.ts';
import { createPinService } from './chat-inbox/pin.ts';
import { createDiscordHistoryClient } from '../../ops/memory-bridge/discord-history.ts';
import { createDiscordClient, createDmSender, createChannelSender, wireEvents, registerCommands } from './discord.ts';

const log = (o) => process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), ...o })}\n`);
const env = (k: string, d?: string): string => {
  const v = process.env[k] ?? d;
  if (v === undefined || v === '') throw new Error(`missing env ${k}`);
  return v;
};
const secret = async (k) => (await readFile(env(k), 'utf8')).trim();

export async function loadConfig() {
  return {
    groupId: env('HUB_GROUP_ID'),
    guildId: env('DISCORD_GUILD_ID'),
    applicationId: env('DISCORD_APPLICATION_ID'),
    discordTokenFile: env('DISCORD_TOKEN_FILE'),
    gatewayKeyFile: env('LLM_GATEWAY_KEY_FILE'),
    gatewayUrl: env('LLM_GATEWAY_URL', 'http://llm-gateway:8790'),
    model: env('LLM_MODEL', MODEL),
    decisionPolicy: env('DECISION_POLICY', 's1'),
    pg: { host: env('HUB_PG_HOST', 'db'), port: Number(env('HUB_PG_PORT', '5432')), database: env('HUB_PG_DATABASE', 'hub'), user: env('HUB_PG_USER', 'hub_app'), passwordFile: env('HUB_PG_PASSWORD_FILE') },
    mail: { url: env('MAIL_URL', 'http://mail-a:8765/mcp/'), tokenFile: env('MAIL_TOKEN_FILE'), projectKey: env('MAIL_PROJECT_KEY', '/data/projects/group-a'), agentName: env('MAIL_AGENT_NAME', 'HubBot') },
    decisionWriter: { url: env('MAIL_WRITER_URL', 'http://validator:8766/mcp/'), senderFile: env('MAIL_WRITER_SENDER_FILE', '/run/bot/hubbot.sender.json') },
    hubUrl: env('HUB_PUBLIC_URL'),
    // 打開白板 button target. Provisional: the Hub web root until per-team board URLs exist.
    boardUrl: process.env.BOT_BOARD_URL || env('HUB_PUBLIC_URL'),
    // Web App origin for per-team boards (/teams/:teamId). Defaults to the board URL's origin.
    webOrigin: process.env.BOT_WEB_ORIGIN || new URL(process.env.BOT_BOARD_URL || env('HUB_PUBLIC_URL')).origin,
    spoolDir: env('TOKEN_SPOOL_DIR', '/spool'),
    presence: env('BOT_PRESENCE_DIGEST', '0') === '1',
    tickMs: Number(env('BOT_TICK_MS', '15000')),
    // 聊天收件匣：Discord／LINE 過濾後導入小組白板。資料表由 20261211000000_chat_inbox.sql 建立。
    chatInbox: {
      enabled: (process.env.BOT_CHAT_INBOX ?? '0') === '1',
      dailyRequests: Number(env('BOT_CHAT_INBOX_DAILY_REQUESTS', String(DEFAULT_CHAT_WORKER.dailyRequests))),
      autoPostMin: Number(env('BOT_CHAT_INBOX_AUTO_POST', String(DEFAULT_CHAT_WORKER.autoPostMin))),
      // 讀小組打開的 Discord 頻道（需要 Message Content intent）。BOT_CHAT_INBOX_DISCORD=0 可以只留 LINE。
      discord: (process.env.BOT_CHAT_INBOX_DISCORD ?? '1') === '1',
    },
    github: {
      tokenFile: process.env.GITHUB_TOKEN_FILE || null,
      token: process.env.GITHUB_TOKEN || process.env.GITHUB_PAT || null,
      defaultRepo: process.env.GITHUB_DEFAULT_REPO || 'yuipan0611/dont-be-a-meat-proxy',
    },
  };
}

/** Accepts H-02's mail-a.env (HTTP_BEARER_TOKEN=…) or a bare token file. */
export function mailToken(text) {
  const t = text.match(/^HTTP_BEARER_TOKEN=([A-Za-z0-9_-]{32,128})$/m)?.[1] ?? text.trim();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(t)) throw new Error('MAIL_TOKEN_FILE has no valid upstream token');
  return t;
}

async function build(cfg) {
  if (!/^[a-z][a-z0-9-]{1,62}$/.test(cfg.groupId) || cfg.mail.projectKey !== '/data/projects/' + cfg.groupId) throw new Error('Group / Mail project mismatch');
  const pool = await createPool(cfg.pg);
  const store = createPgStore({ pool, groupId: cfg.groupId, decisionPolicy: cfg.decisionPolicy });
  const mailClient = createMailClient({ url: cfg.mail.url, token: mailToken(await readFile(cfg.mail.tokenFile, 'utf8')), projectKey: cfg.mail.projectKey, agentName: cfg.mail.agentName });
  const mail = createMailReader({ client: mailClient, projectKey: cfg.mail.projectKey });
  const clock = { nowMs: () => Date.now() };
  return { pool, store, mailClient, mail, clock };
}

async function run(cfg, { once = false } = {}) {
  const { pool, store, mailClient, mail, clock } = await build(cfg);
  const discordToken = await secret('DISCORD_TOKEN_FILE');
  const client = createDiscordClient({ presence: cfg.presence });
  const dm = createDmSender(client);
  const llm = createGatewayClient({ baseUrl: cfg.gatewayUrl, key: (await readFile(cfg.gatewayKeyFile, 'utf8')).trim() });
  const budget = createGatewayBudget({
    store, clock,
    onCapReached: async ({ groupId, day }) => {
      for (const id of await store.ownerDiscordIds(groupId)) {
        await dm.sendDm(id, `共用 LLM 今日請求數額度已用完（${day}，台北日界），明日 00:00 恢復。`).catch(() => {});
      }
    },
    onAuthRequired: async ({ groupId }) => {
      for (const id of await store.ownerDiscordIds(groupId)) {
        await dm.sendDm(id, 'VPS LLM 後端認證失效；請 YUI 依 F-11 操作手冊重新登入或檢查 API key，完成後再查詢。').catch(() => {});
      }
    },
  });
  const assistant = createAssistant({ llm, tools: createReadOnlyTools({ store, mail }), budget, model: cfg.model, system: discordAssistantInstructions, log });
  const connect = createConnect({ store, applier: createSpoolApplier({ dir: cfg.spoolDir, groupId: cfg.groupId }), hubUrl: cfg.hubUrl, log });
  const writer = await createDecisionMailWriter({ ...cfg.decisionWriter, projectKey: cfg.mail.projectKey,
    token: mailToken(await readFile(cfg.mail.tokenFile, 'utf8')) });
  const decisions = createDecisionsManager({ store, discord: dm, mailClient: writer, clock, defaultGuildId: cfg.guildId, policy: cfg.decisionPolicy, log });
  const github = createGitHubClient({
    token: cfg.github?.token,
    tokenFile: cfg.github?.tokenFile,
    defaultRepo: cfg.github?.defaultRepo,
  });
  const taskService = createTaskService({
    store,
    github,
    mailClient: writer,
    defaultRepo: cfg.github?.defaultRepo,
    log,
  });
  const teamStore = createPgTeamStore({ pool });
  const teams = createTeamsService({ store: teamStore, webOrigin: cfg.webOrigin });
  const teamEvents = createTeamEventsDelivery({ store: teamStore, discord: createChannelSender(client), webOrigin: cfg.webOrigin, guildId: cfg.guildId, log });
  // 聊天收件匣：📌 放上白板（訊息右鍵選單）跟著 BOT_CHAT_INBOX 一起開。
  const chatStore = createPgChatStore({ pool });
  const pins = cfg.chatInbox.enabled ? createPinService({ chat: chatStore, teams: teamStore, webOrigin: cfg.webOrigin }) : null;
  const router = createRouter({ store, connect, assistant, decisions, taskService, boardUrl: cfg.boardUrl, teams, pins, log });
  // Issue stage labels follow Mail reports, only when a GitHub token is configured.
  const stageSync = (await github.resolveToken().catch(() => null))
    ? createStageSync({ mail: mailClient, github, repo: cfg.github.defaultRepo, projectKey: cfg.mail.projectKey, marks: store, log })
    : null;
  const bridge = createBridge({ mail, store, clock, log });
  const delivery = createDelivery({ store, discord: dm, clock, presenceEnabled: cfg.presence, boardUrl: cfg.boardUrl, log });
  wireEvents({ client, guildId: cfg.guildId, router, store, presence: cfg.presence, log });
  await client.login(discordToken);
  await new Promise((r) => client.once('ready', r));
  log({ ev: 'ready', guild: cfg.guildId, presence: cfg.presence, llm: 'gateway', model: cfg.model });

  let stopping = false;
  // 聊天收件匣自己一個迴圈：AI 整理一批要幾十秒，不能卡住 Mail 通知和決策。
  const discordSource = cfg.chatInbox.enabled && cfg.chatInbox.discord
    ? createDiscordSource({ store: chatStore, history: createDiscordHistoryClient({ token: discordToken }), log }) : null;
  const chatWorker = cfg.chatInbox.enabled ? createChatWorker({
    store: chatStore, llm, budget, log,
    cfg: { ...DEFAULT_CHAT_WORKER, model: cfg.model, groupId: cfg.groupId,
      dailyRequests: cfg.chatInbox.dailyRequests, autoPostMin: cfg.chatInbox.autoPostMin },
  }) : null;
  const chatLoop = async () => {
    while (chatWorker && !stopping) {
      if (discordSource) {
        try {
          const d = await discordSource.tick();
          if (d.saved || d.failed) log({ ev: 'chat_inbox.discord', ...d });
        } catch (e) { log({ ev: 'chat_inbox.discord_error', error: e.code ?? e.message }); }
      }
      try {
        const r = await chatWorker.tick();
        if (r.chat !== 'wait' && r.chat !== 'idle') log({ ev: 'chat_inbox.tick', ...r });
      } catch (e) { log({ ev: 'chat_inbox.error', error: e.code ?? e.message }); }
      await new Promise((r) => setTimeout(r, cfg.tickMs));
    }
  };
  const tick = async () => {
    const b = await bridge.tick();
    const d = await delivery.tick();
    const dec = await decisions.tick();
    let te = {};
    try { te = await teamEvents.tick(); } catch (e) { log({ ev: 'team_event.unavailable', error: e.code ?? e.message }); }
    let st = {};
    if (stageSync) {
      try { st = await stageSync.tick(); } catch (e) { log({ ev: 'stage.sync_unavailable', error: e.code ?? e.message }); }
    }
    try { await budget.observeBackend({ groupId: cfg.groupId, backend: ((await llm.status()) as { backend?: string }).backend }); }
    catch { log({ ev: 'llm.status_unavailable' }); }
    log({ ev: 'tick', ...b, ...d, ...dec, ...te, ...st });
  };
  if (once) {
    await tick();
    if (discordSource) log({ ev: 'chat_inbox.discord', ...(await discordSource.tick()) });
    if (chatWorker) log({ ev: 'chat_inbox.tick', ...(await chatWorker.tick()) });
  } else {
    void chatLoop();
    while (!stopping) {
      try { await tick(); } catch (e) { log({ ev: 'tick.error', error: e.code ?? e.message }); }
      await new Promise((r) => setTimeout(r, cfg.tickMs));
    }
  }
  const shutdown = async () => { stopping = true; await client.destroy(); await pool.end(); };
  if (once) return shutdown();
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => shutdown().then(() => process.exit(0)));
}

const cmd = process.argv[2] ?? 'run';
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const cfg = await loadConfig();
    if (cmd === 'check-config') log({ ev: 'config.ok', guild: cfg.guildId, presence: cfg.presence, llm: 'gateway' });
    else if (cmd === 'register-commands') log({ ev: 'commands.registered', names: await registerCommands({ token: await secret('DISCORD_TOKEN_FILE'), applicationId: cfg.applicationId, guildId: cfg.guildId }) });
    else if (cmd === 'once') await run(cfg, { once: true });
    else if (cmd === 'run') await run(cfg);
    else throw new Error(`unknown command ${cmd}`);
  } catch (e) {
    log({ ev: 'fatal', error: e.message });
    process.exit(1);
  }
}
