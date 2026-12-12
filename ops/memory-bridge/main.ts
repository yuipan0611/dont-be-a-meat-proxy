#!/usr/bin/env node
// main.ts — L-02b memory bridge service entry (same shape as ops/lifecycle/main.mts).
//
//   node ops/memory-bridge/main.ts run      one writer, ticks every --interval-s
//   node ops/memory-bridge/main.ts once     one tick, then exit (operators / smoke tests)
//   node ops/memory-bridge/main.ts status   counts by status + records not indexed (no credentials)
//   node ops/memory-bridge/main.ts reindex <mailId> [--force]   re-queue / backfill one Mail message
//   node ops/memory-bridge/main.ts discord-backfill --channel <id> [--channel <id>…] [--dry-run]
//        design §4.7: earlier chat of project channels → one masked document per channel per day
//        (needs <private-dir>/discord.token and DISCORD_GUILD_ID; see docs/ops/L02b-memory-bridge.md)
//
// Credentials (files, mode 600, never argv/output):
//   <private-dir>/mail-a.env                  HTTP_BEARER_TOKEN=… (Mail upstream, inside mail_a_net)
//   <private-dir>/memorybridge.sender.json    { agentName, senderToken, projectKey } from ops/bootstrap
//   <private-dir>/hindsight-api.key           Hindsight tenant key (inside memory-net)

import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createMailClient, MailError } from '../../client/mail-client.mjs';
import { createFileStore, LockLostError } from '../lifecycle/store-file.mts';
import { createBridge } from './bridge.ts';
import { createHindsightClient } from './hindsight-client.ts';
import { errorDiagnostic, redactLegacyError } from './diagnostics.ts';
import { backfillChannels, createDiscordHistoryClient, DiscordHistoryError } from './discord-history.ts';

const systemClock = { nowMs: () => Date.now() };
const log = (obj) => console.log(JSON.stringify({ t: new Date().toISOString(), svc: 'memory-bridge', ...obj }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class BridgeIdentityError extends Error {}

async function privateText(path) {
  const st = await stat(path);
  if ((st.mode & 0o077) !== 0) throw new Error(`${path} must not be readable by group/others (chmod 600)`);
  return readFile(path, 'utf8');
}

export async function loadIdentity(privateDir) {
  const env = await privateText(join(privateDir, 'mail-a.env'));
  const token = env.match(/^HTTP_BEARER_TOKEN=([A-Za-z0-9_-]{32,128})$/m)?.[1];
  if (!token) throw new Error('mail-a.env has no valid HTTP_BEARER_TOKEN');
  const sender = JSON.parse(await privateText(join(privateDir, 'memorybridge.sender.json')));
  for (const k of ['agentName', 'senderToken', 'projectKey']) {
    if (typeof sender[k] !== 'string' || !sender[k]) throw new Error(`memorybridge.sender.json missing ${k}`);
  }
  const hindsightKey = (await privateText(join(privateDir, 'hindsight-api.key'))).trim();
  if (!hindsightKey) throw new Error('hindsight-api.key is empty');
  return { token, hindsightKey, ...sender };
}

async function checkWriterState(store, bank) {
  const { requests } = await store.snapshot();
  if (Object.values<any>(requests).some((r) => r.bank !== bank)) {
    throw new BridgeIdentityError('BRIDGE_STATE_BANK_MISMATCH');
  }
  const hasLegacyError = (r) => r.lastError && Object.hasOwn(r.lastError, 'message');
  if (!Object.values<any>(requests).some(hasLegacyError)) return;
  await store.transact((tx) => {
    for (const r of tx.listRequests(hasLegacyError)) {
      tx.putRequest({ ...r, lastError: redactLegacyError(r.lastError) });
    }
  });
}

export async function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'private-dir': { type: 'string', default: process.env.HUB_PRIVATE_DIR ?? '/var/lib/neighbor-hub/private' },
      'data-dir': { type: 'string', default: process.env.BRIDGE_DATA_DIR ?? '/var/lib/neighbor-hub/memory-bridge' },
      url: { type: 'string', default: process.env.BRIDGE_MAIL_URL ?? 'http://127.0.0.1:8765/mcp/' },
      hindsight: { type: 'string', default: process.env.BRIDGE_HINDSIGHT_URL ?? 'http://hindsight:8888' },
      'group-id': { type: 'string', default: process.env.HUB_GROUP_ID ?? 'group-a' },
      bank: { type: 'string', default: process.env.BRIDGE_BANK },
      'interval-s': { type: 'string', default: process.env.BRIDGE_INTERVAL_S ?? '15' },
      'lease-s': { type: 'string', default: '60' },
      force: { type: 'boolean', default: false },
      channel: { type: 'string', multiple: true, default: (process.env.BRIDGE_DISCORD_CHANNELS ?? '').split(',').map((c) => c.trim()).filter(Boolean) },
      guild: { type: 'string', default: process.env.DISCORD_GUILD_ID ?? '' },
      'discord-token-file': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const cmd = positionals[0] ?? 'run';
  const store = createFileStore({ dir: values['data-dir'], clock: systemClock, leaseMs: Number(values['lease-s']) * 1000 });

  if (cmd === 'status') {
    const s = await store.snapshot();
    const by = {};
    for (const r of Object.values<any>(s.requests)) by[r.status] = (by[r.status] ?? 0) + 1;
    const notIndexed = Object.values<any>(s.requests).filter((r) => r.status !== 'indexed')
      .map((r) => ({ mailId: r.mailId, kind: r.kind, status: r.status, attempts: r.attempts,
        lastAttemptAt: r.lastAttemptAt && new Date(r.lastAttemptAt).toISOString(), nextTryAt: r.nextTryAt && new Date(r.nextTryAt).toISOString(), lastError: redactLegacyError(r.lastError) }));
    const lastIndexed = Math.max(0, ...Object.values<any>(s.requests).map((r) => r.indexedAt ?? 0));
    console.log(JSON.stringify({ cursor: s.cursor, byStatus: by, lastIndexedAt: lastIndexed ? new Date(lastIndexed).toISOString() : null, notIndexed }, null, 2));
    return 0;
  }
  if (!['run', 'once', 'reindex', 'discord-backfill'].includes(cmd)) {
    console.error('usage: main.mjs run | once | status | reindex <mailId> [--force] | discord-backfill --channel <id>… [--dry-run]');
    return 2;
  }

  const groupId = values['group-id'];
  const bank = values.bank ?? groupId;
  if (!/^[a-z][a-z0-9-]{1,62}$/.test(groupId)) throw new BridgeIdentityError('BRIDGE_INVALID_GROUP');
  if (bank !== groupId) throw new BridgeIdentityError('BRIDGE_BANK_GROUP_MISMATCH');
  const id = await loadIdentity(values['private-dir']);
  if (id.projectKey !== `/data/projects/${groupId}`) throw new BridgeIdentityError('BRIDGE_SENDER_GROUP_MISMATCH');
  const mail = createMailClient({ url: values.url, token: id.token, projectKey: id.projectKey, agentName: id.agentName, senderToken: id.senderToken });
  const hindsight = createHindsightClient({ url: values.hindsight, apiKey: id.hindsightKey });
  const bridge = createBridge({ mail, hindsight, store, clock: systemClock, bank, log });

  const lock = await store.acquireLock();
  if (!lock.acquired) {
    log({ ev: 'standby', reason: 'another bridge writer holds the lock', holder: lock.holder });
    if (cmd !== 'run') return 3;
  }

  const tokenFile = values['discord-token-file'] ?? join(values['private-dir'], 'discord.token');
  /** One pass over the configured channels; returns true when it finished without error. */
  async function discordBackfill() {
    try {
      const token = (await privateText(tokenFile)).trim();
      if (!token) throw new Error('discord token file is empty');
      const results = await backfillChannels(values.channel, {
        discord: createDiscordHistoryClient({ token }), hindsight, bank, guildId: values.guild,
        dataDir: values['data-dir'], log, renewLock: () => store.renewLock(), dryRun: values['dry-run'],
      });
      log({ ev: 'discord_backfill_done', channels: results.length });
      return true;
    } catch (e) {
      if (e instanceof LockLostError) throw e;
      if (e instanceof DiscordHistoryError) log({ ev: 'discord_backfill_failed', code: e.code, status: e.status });
      else log({ ev: 'discord_backfill_failed', ...errorDiagnostic('DISCORD_BACKFILL_FAILED', e) });
      return false;
    }
  }

  if (cmd === 'discord-backfill') {
    try {
      if (!values.channel.length || !values.guild) { console.error('discord-backfill needs --channel <id> and --guild / DISCORD_GUILD_ID'); return 2; }
      await checkWriterState(store, bank);
      return (await discordBackfill()) ? 0 : 1;
    } finally {
      await store.releaseLock();
    }
  }

  if (cmd === 'reindex') {
    try {
      await checkWriterState(store, bank);
      const mailId = Number(positionals[1]);
      if (!Number.isInteger(mailId) || mailId <= 0) { console.error('usage: main.mjs reindex <mailId> [--force]'); return 2; }
      const r = await bridge.reindex(mailId, { force: values.force });
      log({ ev: 'reindex_queued', mail_id: mailId, status: r.status });
      return 0;
    } finally {
      await store.releaseLock();
    }
  }

  const intervalMs = Number(values['interval-s']) * 1000;
  // The running writer also refreshes configured channels (BRIDGE_DISCORD_CHANNELS) every few hours,
  // so new chat keeps reaching Hindsight. Off unless channels, guild and the token file are all present.
  const discordEveryMs = Number(process.env.BRIDGE_DISCORD_INTERVAL_H ?? '6') * 3600_000;
  let discordOn = cmd === 'run' && values.channel.length > 0 && Boolean(values.guild);
  if (discordOn) discordOn = await stat(tokenFile).then(() => true, () => false);
  let nextDiscordAt = 0;
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  let stateChecked = false;
  try {
    for (;;) {
      const held = (await store.acquireLock()).acquired;
      if (held) {
        if (!stateChecked) {
          await checkWriterState(store, bank);
          stateChecked = true;
        }
        try {
          const r = await bridge.tick();
          log({ ev: 'tick', ...r });
          if (discordOn && Date.now() >= nextDiscordAt) {
            const ok = await discordBackfill();
            nextDiscordAt = Date.now() + (ok ? discordEveryMs : Math.min(discordEveryMs, 15 * 60_000));
          }
        } catch (e) {
          if (e instanceof LockLostError) { log({ ev: 'lock_lost', holder: e.holder }); return 4; }
          if (e instanceof MailError && e.code === 'E-AUTH') { log({ ev: 'fatal', code: e.code, msg: 'Mail rejected bridge credentials' }); return 2; }
          log({ ev: 'tick_failed', ...errorDiagnostic('BRIDGE_TICK_FAILED', e) });
          if (cmd === 'once') return 1;
        }
      }
      if (cmd === 'once' || stopping) return 0;
      for (let waited = 0; waited < intervalMs && !stopping; waited += 250) await sleep(250);
      if (stopping) return 0;
    }
  } finally {
    await store.releaseLock();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (e) => {
    log({ ev: 'crash', ...(e instanceof BridgeIdentityError ? { code: e.message } : errorDiagnostic('BRIDGE_CRASH', e)) });
    process.exit(1);
  });
}
