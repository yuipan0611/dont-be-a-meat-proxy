// Unit tests for hub-hook.mjs (H-04). Seam: runHook(mode, { input, env, deps }) → { stdout, stderr, exitCode }.
// The Hub is an in-memory fake with the mail-client interface; time is a FakeClock.
import { test, after } from 'node:test';
import { rmSync } from 'node:fs';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHook } from '../hub-hook.mjs';
import { createFakeHub } from './helpers/fake-hub.mjs';
import { FakeClock } from './helpers/fakes.mjs';

const CONFIG = {
  v: 1, group_id: 'group-a', project_key: '/data/projects/group-a', hub_mail_url: 'https://hub.example/mcp/',
  agents: { darwin: 'BlueLake', win32: 'RedStone' }, peers: ['BlueLake', 'RedStone'], clock_agent: 'JadeBluff',
  recent_handoffs: 5, poll_seconds: 15,
};

const tempDirs = [];
after(() => { for (const d of tempDirs) rmSync(d, { recursive: true, force: true }); });

/** One machine: its project dir (with hub-client.json), its local data dir, and deps wired to the fake hub. */
function machine(hub, { agent = 'RedStone', clock = new FakeClock(Date.parse('2026-11-18T01:00:00Z')), alive = () => true, revision = () => 'rev-0' } = {}) {
  const projectDir = mkdtempSync(join(tmpdir(), 'hubhook-proj-'));
  tempDirs.push(projectDir);
  writeFileSync(join(projectDir, 'hub-client.json'), JSON.stringify(CONFIG));
  const dataDir = mkdtempSync(join(tmpdir(), 'hubhook-data-'));
  tempDirs.push(dataDir);
  const env = { HUB_TOKEN: 'test-device-token', HUB_SENDER_TOKEN: 'test-sender', HUB_AGENT: agent, HUB_DATA_DIR: dataDir, CLAUDE_PROJECT_DIR: projectDir };
  const proc = { pid: 4242, ppid: 777 };
  const deps = {
    clock,
    createClient: (opts) => { assert.equal(opts.agentName, agent); return hub.client(agent); },
    ppid: () => proc.ppid,
    pid: proc.pid,
    isAlive: (pid) => alive(pid),
    workRevision: () => revision(),
  };
  const run = (mode, input = {}, extra = {}) => runHook(mode, { input: { session_id: 'sess-1', ...input }, env, deps: { ...deps, ...extra }, args: extra.args ?? [] });
  return { run, env, deps, dataDir, projectDir, clock, proc };
}

const handoff = (over = {}) => ({
  to: ['RedStone'], subject: 'TC02 交接', kind: 'handoff', intent: 'action', sourceSession: 'mac-1',
  summary: '登入頁 Figma 已完成，下一步 /login，截止 11/20',
  text: 'TC02 交接：登入頁 Figma 已完成，下一步實作 /login 路由，截止 11/20。PR：https://github.com/o/r/pull/1',
  links: ['https://github.com/o/r/pull/1'], unfinished: ['/login 路由'], ...over,
});

const ctx = (r) => JSON.parse(r.stdout).hookSpecificOutput.additionalContext;

test('start: an unread handoff is shown verbatim with its ID before the first instruction', async () => {
  const hub = createFakeHub();
  const sent = await hub.send('BlueLake', handoff());
  const win = machine(hub);
  const r = await win.run('start', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(r.exitCode, 0);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.hookEventName, 'SessionStart');
  const c = ctx(r);
  assert.match(c, new RegExp(`#${sent.messageId}\\b`));
  assert.ok(c.includes(handoff().text), 'original text verbatim');
  assert.ok(c.includes('https://github.com/o/r/pull/1'));
});

/** Runs a long-lived mode (watch) on the FakeClock, advancing time until it settles. */
async function drive(promise, clock, { stepMs = 500, maxMs = 4 * 3600_000 } = {}) {
  let settled = false, value;
  promise.then((v) => { settled = true; value = v; });
  // Give real fs/promises work (inbox staging) a real millisecond between fake-clock steps; otherwise a
  // request timeout can fire on the fake clock before its reply arrives and the run looks like an outage.
  for (let t = 0; !settled && t <= maxMs; t += stepMs) { await clock.advance(stepMs); await new Promise((r) => setTimeout(r, 1)); }
  assert.ok(settled, 'mode did not finish');
  return value;
}

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { MailError } from '../mail-client.mjs';
import { DEFAULTS } from '../hub-hook.mjs';
const outbox = (m) => (existsSync(join(m.dataDir, 'outbox')) ? readdirSync(join(m.dataDir, 'outbox')) : []);

test('client journal creates private outbox data and repairs old state on SessionStart', { skip: process.platform === 'win32' }, async () => {
  const hub = createFakeHub();
  hub.down();
  const m = machine(hub);
  const mode = (name) => statSync(join(m.dataDir, name)).mode & 0o777;
  const previousUmask = process.umask(0o022);
  try {
    rmSync(m.dataDir, { recursive: true });
    await m.run('checkpoint', handoff({ to: ['BlueLake'] }));
    const [name] = outbox(m);
    assert.ok(name, 'checkpoint was queued');
    const queued = `outbox/${name}`;
    assert.equal(mode('.'), 0o700);
    assert.equal(mode('outbox'), 0o700);
    assert.equal(mode(queued), 0o600);
    chmodSync(m.dataDir, 0o755);
    chmodSync(join(m.dataDir, 'outbox'), 0o755);
    chmodSync(join(m.dataDir, queued), 0o644);
    writeFileSync(join(m.dataDir, 'hook.log'), '', { mode: 0o644 });
    await m.run('start');
    for (const dir of ['.', 'outbox', 'sessions']) assert.equal(mode(dir), 0o700, dir);
    for (const file of [queued, 'hook.log', 'sessions/sess-1.json']) assert.equal(mode(file), 0o600, file);
  } finally {
    process.umask(previousUmask);
  }
});

// ---- start (FR-09, FR-10, AC-03.x, TC-02, TC-04) ----

test('start: with no unread it says so explicitly and still lists recent handoffs (AC-03.2)', async () => {
  const hub = createFakeHub();
  await hub.send('RedStone', handoff({ to: ['BlueLake'], subject: '別人的交接' }));
  const c = ctx(await machine(hub).run('start'));
  assert.match(c, /沒有給你的新項目/);
  assert.match(c, /最近 5 則交接/);
  assert.match(c, /別人的交接/);
});

test('start: Hub unreachable says it cannot fetch, never "no new items" (AC-03.4, TC-04)', async () => {
  const hub = createFakeHub();
  hub.down();
  const c = ctx(await machine(hub).run('start'));
  assert.match(c, /無法取得交接與專案現況/);
  assert.doesNotMatch(c, /沒有給你的新項目/);
});

test('start: missing HUB_TOKEN is reported as "cannot fetch", not as an empty inbox', async () => {
  const hub = createFakeHub();
  const m = machine(hub);
  delete m.env.HUB_TOKEN;
  const c = ctx(await m.run('start'));
  assert.match(c, /HUB_TOKEN/);
  assert.match(c, /無法取得交接與專案現況/);
  assert.doesNotMatch(c, /沒有給你的新項目/);
});

test('start: unread items are listed oldest first', async () => {
  const hub = createFakeHub();
  const a = await hub.send('BlueLake', handoff({ subject: '第一則' }));
  const b = await hub.send('BlueLake', handoff({ subject: '第二則', kind: 'help' }));
  const c = ctx(await machine(hub).run('start'));
  assert.ok(c.indexOf(`#${a.messageId}｜`) < c.indexOf(`#${b.messageId}｜`));
});

test('start: an item shown in full is read afterwards — not new in the next session, and marked read on the Hub (AC-03.3)', async () => {
  const hub = createFakeHub();
  const sent = await hub.send('BlueLake', handoff());
  const win = machine(hub);
  await win.run('start', { session_id: 's-a' });
  assert.deepEqual(hub.readsOf('RedStone'), [sent.messageId]);
  const again = ctx(await win.run('start', { session_id: 's-b' }));
  assert.match(again, /沒有給你的新項目/);
  assert.match(again, new RegExp(`#${sent.messageId}｜`), 'still visible in recent handoffs');
});

test('start: recent handoffs are the newest N=5, newest first', async () => {
  const hub = createFakeHub();
  for (let i = 1; i <= 7; i++) await hub.send('BlueLake', handoff({ to: ['RedStone'], subject: `交接${i}` }));
  const c = ctx(await machine(hub).run('start'));
  const section = c.slice(c.indexOf('專案現況'));
  const order = [...section.matchAll(/交接(\d)/g)].map((x) => Number(x[1]));
  assert.deepEqual(order, [7, 6, 5, 4, 3]);
});

test('start: an over-long original is clipped, stays unread, and points to `read`', async () => {
  const hub = createFakeHub();
  const sent = await hub.send('BlueLake', handoff({ text: '長'.repeat(DEFAULTS.fullTextLimit + 10) }));
  const win = machine(hub);
  const c = ctx(await win.run('start'));
  assert.match(c, new RegExp(`hub-hook.mjs read ${sent.messageId}`));
  assert.deepEqual(hub.readsOf('RedStone'), []);
  assert.match((await win.run('inbox')).stdout, new RegExp(`#${sent.messageId}｜`));
});

test('start: after a kill -9 session it says so, names the last saved checkpoint, and reports session.closed (CLI-03)', async () => {
  const hub = createFakeHub();
  const dead = new Set([999]);
  const mac = machine(hub, { agent: 'BlueLake', alive: (pid) => !dead.has(pid), revision: () => 'rev-1' });
  mac.proc.ppid = 999; // the Claude process of the first session
  await mac.run('start', { session_id: 's-old' });
  const cp = await mac.run('checkpoint', { summary: '做了登入頁', text: '登入頁完成，/login 未做', unfinished: ['/login'] });
  const id = Number(cp.stdout.match(/#(\d+)/)[1]);
  // Claude is SIGKILLed: no `end`. A new session starts under a new Claude process.
  mac.proc.ppid = 1001;
  const c = ctx(await mac.run('start', { session_id: 's-new' }));
  assert.match(c, /上次 session 未正常交接（s-old/);
  assert.match(c, new RegExp(`上次已保存交接 #${id}`));
  const closed = hub.inboxOf('JadeBluff');
  assert.equal(closed.length, 1);
  assert.deepEqual(
    (({ event_type, recipient_session, agent, reason }) => ({ event_type, recipient_session, agent, reason }))(JSON.parse(closed[0].body_md)),
    { event_type: 'session.closed', recipient_session: 's-old', agent: 'BlueLake', reason: 'crashed' });
});

test('start: a crashed session with no checkpoint is reported without inventing a summary', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake', alive: () => false });
  await mac.run('start', { session_id: 's-old' });
  const c = ctx(await mac.run('start', { session_id: 's-new' }));
  assert.match(c, /上次沒有已保存的交接；不補寫/);
  assert.equal(hub.inboxOf('RedStone').length, 0);
});

test('start: another session of this agent that is still running is not called crashed', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake', alive: () => true });
  await mac.run('start', { session_id: 's-1' });
  const c = ctx(await mac.run('start', { session_id: 's-2' }));
  assert.doesNotMatch(c, /未正常交接/);
});

// ---- watch (CLI-02, F-09) ----

test('watch: a new message wakes Claude with a short notice (ID + summary + how to read), not the full text', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const p = win.run('watch');
  await win.clock.advance(1000);
  const sent = await hub.send('BlueLake', handoff({ intent: 'question', kind: 'help' }));
  const r = await drive(p, win.clock);
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, new RegExp(`nekonode 新訊息 #${sent.messageId}（不是錯誤）`));
  assert.match(r.stderr, /help\/question/);
  assert.match(r.stderr, new RegExp(`hub-hook.mjs read ${sent.messageId}`));
  assert.ok(!r.stderr.includes('PR：https://github.com/o/r/pull/1'), 'full text stays in staging');
  assert.ok(r.stderr.split('\n').length === 1);
});

test('watch: polls every 15 s, so a message is seen within one poll interval', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const t0 = win.clock.now();
  const p = win.run('watch');
  await win.clock.advance(20_000);
  await hub.send('BlueLake', handoff());
  const sentAt = win.clock.now();
  const r = await drive(p, win.clock, { stepMs: 250 });
  assert.equal(r.exitCode, 2);
  const lag = win.clock.now() - sentAt;
  assert.ok(lag <= 15_000, `detected ${lag} ms after send`);
  assert.ok(win.clock.now() - t0 >= 30_000 - 1);
});

test('watch: a message already announced in this session does not wake it again', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  await hub.send('BlueLake', handoff());
  const first = await drive(win.run('watch'), win.clock);
  assert.equal(first.exitCode, 2);
  const second = await drive(win.run('watch', {}, { watchMaxMs: 60_000 }), win.clock);
  assert.match(second.stderr, /例行重新掛載/);
  assert.doesNotMatch(second.stderr, /nekonode 新訊息/);
});

test('watch: only one watcher per session — a second one exits 0 at once while the first is alive', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const first = win.run('watch');
  await win.clock.advance(1000);
  const second = await win.run('watch', {}, { pid: 5555 });
  assert.equal(second.exitCode, 0);
  assert.equal(second.stderr, '');
  await hub.send('BlueLake', handoff());
  assert.equal((await drive(first, win.clock)).exitCode, 2);
});

test('watch: when its Claude process is gone it exits 0 without reading the Hub (F-09 orphan fix)', async () => {
  const hub = createFakeHub();
  let claudeAlive = true;
  const win = machine(hub, { alive: (pid) => (pid === 777 ? claudeAlive : true) });
  await win.run('start');
  const p = win.run('watch');
  await win.clock.advance(1000);
  claudeAlive = false; // kill -9 of Claude; on POSIX the watcher would also be re-parented
  await hub.send('BlueLake', handoff());
  const callsBefore = hub.calls.length;
  const r = await drive(p, win.clock);
  assert.equal(r.exitCode, 0);
  assert.equal(r.stderr, '');
  assert.equal(hub.calls.filter((c) => c.agent === 'RedStone').length, hub.calls.slice(0, callsBefore).filter((c) => c.agent === 'RedStone').length, 'no Hub calls after orphaning');
  assert.match((await win.run('inbox')).stdout, /#1｜/, 'message is left for the next session');
});

test('watch: re-parenting alone (ppid changed) also counts as orphaned', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const p = win.run('watch');
  await win.clock.advance(1000);
  win.proc.ppid = 1;
  assert.equal((await drive(p, win.clock)).exitCode, 0);
});

test('watch: expires itself after 55 min with a re-arm notice — before the 3600 s hook timeout in the template', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const t0 = win.clock.now();
  const r = await drive(win.run('watch'), win.clock, { stepMs: 5_000 });
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /例行重新掛載/);
  const elapsed = win.clock.now() - t0;
  assert.ok(elapsed >= 55 * 60_000 && elapsed < 56 * 60_000, `expired after ${elapsed} ms`);
  const tpl = JSON.parse(readFileSync(new URL('../templates/claude-settings.json', import.meta.url), 'utf8'));
  const watchTimeouts = Object.values(tpl.hooks).flatMap((g) => g.flatMap((x) => x.hooks)).filter((h) => h.args?.includes('watch'));
  assert.equal(watchTimeouts.length, 2);
  for (const h of watchTimeouts) {
    assert.equal(h.asyncRewake, true);
    assert.ok(DEFAULTS.watchMaxMs + DEFAULTS.pollMs + 10_000 < h.timeout * 1000, 'self-expiry (+ one poll) must beat the hook timeout');
  }
});

test('watch: a revoked token wakes Claude once, then later watchers stay quiet instead of looping', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  hub.down(new MailError('E-AUTH', '連線未授權或已撤銷', { reason: 'unauthorized' }));
  const r = await drive(win.run('watch'), win.clock);
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /授權失敗/);
  const again = await drive(win.run('watch'), win.clock);
  assert.equal(again.exitCode, 0);
});

test('watch: an unreachable Hub wakes Claude once after ~1 min and keeps retrying, then delivers when it is back', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  hub.down();
  const r = await drive(win.run('watch'), win.clock);
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /暫時連不上/);
  const p = win.run('watch');
  await win.clock.advance(5 * 60_000);
  hub.up();
  await hub.send('BlueLake', handoff());
  const back = await drive(p, win.clock);
  assert.match(back.stderr, /nekonode 新訊息 #1/);
});

// ---- checkpoint / send / stop (CLI-03, FR-08, AC-02.4, AC-04.x) ----

test('checkpoint: saves a handoff to the peer agent, marked as written by the agent, and says "已保存 #ID"', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake' });
  await mac.run('start');
  const r = await mac.run('checkpoint', { summary: '登入頁完成', text: '細節……', links: ['https://github.com/o/r/pull/2'], unfinished: ['/login'] });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /^已保存 #1（交接給 RedStone）/);
  const [m] = hub.inboxOf('RedStone');
  assert.match(m.subject, /^agent 自動交接：/);
  const env = JSON.parse(m.body_md);
  assert.equal(env.source_session, 'sess-1');
  assert.equal(env.kind, 'handoff');
});

test('checkpoint while the Hub is down says "未送達", keeps it, and a later stop resends it exactly once (AC-02.4, AC-04.2)', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake' });
  await mac.run('start');
  hub.down();
  const r = await mac.run('checkpoint', { summary: 's', text: 't' });
  assert.equal(r.exitCode, 1);
  assert.match(r.stderr, /未送達/);
  assert.equal(outbox(mac).length, 1);
  hub.up();
  const stop = await mac.run('stop', { stop_hook_active: false });
  assert.match(JSON.parse(stop.stdout).systemMessage, /已補送.*已保存 #1/);
  await mac.run('stop', {});
  assert.equal(hub.inboxOf('RedStone').length, 1);
  assert.equal(outbox(mac).length, 0);
});

test('a timed-out send stays "保存結果未確認" and the resend reuses the same key, so the Hub keeps one message', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake' });
  await mac.run('start');
  const first = hub.client('BlueLake');
  // The Hub stores it but the reply is lost.
  hub.failNext(new MailError('E-HUB', 'timeout', { reason: 'timeout', delivery: 'unconfirmed', retryable: true }));
  const r = await mac.run('send', { to: ['RedStone'], subject: 'q', kind: 'help', intent: 'question', summary: 's', text: 't' });
  assert.match(r.stderr, /保存結果未確認/);
  const key = JSON.parse(readFileSync(join(mac.dataDir, 'outbox', outbox(mac)[0]), 'utf8')).key;
  await first.sendItem({ ...JSON.parse(readFileSync(join(mac.dataDir, 'outbox', outbox(mac)[0]), 'utf8')).item }); // what the Hub had actually stored
  await mac.run('stop', {});
  assert.equal(hub.inboxOf('RedStone').length, 1);
  assert.equal(JSON.parse(hub.messages[0].body_md).client_event_id, key);
});

test('send: an unknown recipient or a secret is rejected locally and nothing is queued', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake' });
  await mac.run('start');
  const r1 = await mac.run('send', { to: ['win-claud'], subject: 'x', summary: 's', text: 't' });
  assert.match(r1.stderr, /^未寫入/);
  const r2 = await mac.run('send', { to: ['RedStone'], subject: 'x', summary: 's', text: 'key sk-abcdefghijklmnopqrstuvwxyz123456' });
  assert.match(r2.stderr, /^未寫入/);
  assert.equal(outbox(mac).length, 0);
  assert.equal(hub.messages.length, 0);
});

test('stop: work changed without a checkpoint → asks once; not again for the same state or when stop_hook_active', async () => {
  const hub = createFakeHub();
  let rev = 'rev-0';
  const mac = machine(hub, { agent: 'BlueLake', revision: () => rev });
  await mac.run('start');
  assert.equal((await mac.run('stop', {})).stdout, '', 'no change yet');
  rev = 'rev-1';
  assert.equal(JSON.parse((await mac.run('stop', { stop_hook_active: true })).stdout || '{}').decision, undefined);
  const r = await mac.run('stop', {});
  assert.equal(JSON.parse(r.stdout).decision, 'block');
  assert.match(JSON.parse(r.stdout).reason, /checkpoint/);
  assert.equal((await mac.run('stop', {})).stdout, '', 'same state: no second block');
});

test('stop: no block after a checkpoint covers the current work, and none for a mail-only wake turn', async () => {
  const hub = createFakeHub();
  let rev = 'rev-0';
  const mac = machine(hub, { agent: 'BlueLake', revision: () => rev });
  await mac.run('start');
  rev = 'rev-2';
  await mac.run('checkpoint', { summary: 's', text: 't' });
  assert.equal((await mac.run('stop', {})).stdout, '');
});

// ---- end (CLI-02 end, API-06 session.closed) ----

test('end: reports session.closed to the clock agent, closes the session, and the next start sees a clean exit', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake', alive: () => false });
  await mac.run('start', { session_id: 's-1' });
  const r = await mac.run('end', { session_id: 's-1', reason: 'prompt_input_exit' });
  assert.equal(r.exitCode, 0);
  const [closed] = hub.inboxOf('JadeBluff');
  assert.equal(JSON.parse(closed.body_md).reason, 'prompt_input_exit');
  const c = ctx(await mac.run('start', { session_id: 's-2' }));
  assert.doesNotMatch(c, /未正常交接/);
});

test('end: with the Hub down, session.closed waits in the journal and the next start resends and reports it', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake', alive: () => false });
  await mac.run('start', { session_id: 's-1' });
  hub.down();
  const r = await mac.run('end', { session_id: 's-1', reason: 'other' });
  assert.match(r.stderr, /未送出/);
  hub.up();
  const c = ctx(await mac.run('start', { session_id: 's-2' }));
  assert.match(c, /上次有 1 則未送出/);
  assert.match(c, /已補送：session.closed（s-1）/);
  assert.equal(hub.inboxOf('JadeBluff').length, 1);
});

test('end: stops this session\'s watcher', async () => {
  const hub = createFakeHub();
  const killed = [];
  const win = machine(hub);
  await win.run('start');
  const p = win.run('watch');
  await win.clock.advance(1000);
  await win.run('end', { reason: 'other' }, { pid: 9999, kill: (pid) => killed.push(pid) });
  assert.deepEqual(killed, [4242]);
  win.proc.ppid = 1;
  await drive(p, win.clock);
});

// ---- read / inbox (FR-10, FR-13) ----

test('read: prints the original verbatim, marks it read on the Hub, and it leaves the inbox', async () => {
  const hub = createFakeHub();
  const text = '逐字 😀\r\n```js\nx()\n```';
  const sent = await hub.send('BlueLake', handoff({ text }));
  const win = machine(hub);
  await win.run('inbox');
  const r = await win.run('read', {}, { args: [String(sent.messageId)] });
  assert.ok(r.stdout.includes(text.split('\n').join('\n    ')));
  assert.deepEqual(hub.readsOf('RedStone'), [sent.messageId]);
  assert.match((await win.run('inbox')).stdout, /沒有給你的新項目/);
});

// ---- HubClock alignment (H-05: ops/lifecycle/protocol.mjs) ----
import { buildClientControl, clientControlKey, resultText } from '../../ops/lifecycle/protocol.mjs';

test('a question or action request CCs the configured HubClock; handoffs and checkpoints do not', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake' });
  await mac.run('start');
  await mac.run('send', { to: ['RedStone'], subject: 'q', kind: 'help', intent: 'question', summary: 's', text: 't' });
  await mac.run('send', { to: ['RedStone'], subject: 'a', kind: 'task', intent: 'action', summary: 's', text: 't' });
  await mac.run('send', { to: ['RedStone'], subject: 'h', kind: 'handoff', summary: 's', text: 't' });
  await mac.run('checkpoint', { summary: 's', text: 't' });
  assert.deepEqual(hub.messages.map((m) => [m.subject, m.cc]), [['q', ['JadeBluff']], ['a', ['JadeBluff']], ['h', []], ['agent 自動交接：s', []]]);
});

test('replyTo answers in the root thread to the asker, and records the answer with an `answer` control (not a CC)', async () => {
  const hub = createFakeHub();
  const q = await hub.send('BlueLake', handoff({ kind: 'help', intent: 'question', subject: 'README 第一行？' }));
  const win = machine(hub);
  await win.run('start');
  const r = await win.run('send', { replyTo: q.messageId, summary: '第一行是標題', text: '# 燈塔專案' });
  assert.equal(r.exitCode, 0, r.stderr);
  const reply = hub.messages.at(-1);
  const replyMsg = hub.messages.find((m) => m.subject === 'Re: README 第一行？');
  assert.deepEqual([replyMsg.to, replyMsg.cc, replyMsg.thread_id], [['BlueLake'], [], q.threadId]);
  assert.deepEqual(JSON.parse(reply.body_md), buildClientControl({ eventType: 'answer', rootMailId: q.messageId, recipientSession: 'sess-1', agent: 'RedStone' }));
  assert.deepEqual(reply.to, ['JadeBluff']);
  // The asker sees it as a reply, not as a new action request.
  const mac = machine(hub, { agent: 'BlueLake' });
  const c = ctx(await mac.run('start'));
  assert.match(c, /這是同一串裡的回覆/);
  assert.doesNotMatch(c, /這是動作請求/);
});

test('presented / choice / session.closed use the exact H-05 control shape and fixed keys', async () => {
  const hub = createFakeHub();
  const req = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '刪除舊分支' }));
  const win = machine(hub, { alive: () => false });
  await win.run('start', { session_id: 's-9' });
  assert.match((await win.run('presented', {}, { args: [String(req.messageId)] })).stdout, /^已保存 #\d+（presented，請求 #1）/);
  assert.match((await win.run('choice', {}, { args: [String(req.messageId), 'approve', '可以'] })).stdout, /choice approve/);
  await win.run('end', { session_id: 's-9', reason: 'prompt_input_exit' });
  const controls = hub.messages.filter((m) => m.topic === 'control');
  const expect = [
    buildClientControl({ eventType: 'presented', rootMailId: 1, recipientSession: 's-9', agent: 'RedStone' }),
    buildClientControl({ eventType: 'choice', rootMailId: 1, recipientSession: 's-9', agent: 'RedStone', choice: 'approve', reason: '可以' }),
    buildClientControl({ eventType: 'session.closed', rootMailId: null, recipientSession: 's-9', agent: 'RedStone', reason: 'prompt_input_exit' }),
  ];
  assert.deepEqual(controls.map((m) => JSON.parse(m.body_md)), expect);
  assert.deepEqual(controls.map((m) => m.to), [['JadeBluff'], ['JadeBluff'], ['JadeBluff']]);
  assert.equal(controls[0].thread_id, req.threadId);
  const keys = controls.map((m) => JSON.parse(m.body_md)).map((c) => clientControlKey({ groupId: 'group-a', eventType: c.event_type, rootMailId: c.root_mail_id, agent: 'RedStone', recipientSession: 's-9' }));
  // Re-sending the same choice replays on the same key (no second record).
  await win.run('choice', {}, { args: [String(req.messageId), 'approve', '可以'] });
  assert.equal(hub.messages.filter((m) => m.topic === 'control').length, 3);
  assert.equal(new Set(keys).size, 3);
});

test('choice is refused before the request is staged locally, and with anything but approve|reject', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  assert.match((await win.run('choice', {}, { args: ['42', 'approve'] })).stderr, /本機找不到 #42/);
  assert.match((await win.run('choice', {}, { args: ['42', 'yes'] })).stderr, /用法/);
});

test('with clock_agent unset (template placeholder) nothing is sent to a guessed name, and start warns', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake', alive: () => false });
  writeFileSync(join(mac.projectDir, 'hub-client.json'), JSON.stringify({ ...CONFIG, clock_agent: '<H-02 bootstrap 產生的 HubClock 名稱>' }));
  const c = ctx(await mac.run('start', { session_id: 's-1' }));
  assert.match(c, /HubClock 名稱未設定/);
  const r = await mac.run('send', { to: ['RedStone'], subject: 'q', kind: 'help', intent: 'question', summary: 's', text: 't' });
  assert.match(r.stdout, /已保存 #1.*HubClock 名稱未設定/);
  await mac.run('end', { session_id: 's-1' });
  assert.deepEqual(hub.messages.map((m) => m.cc), [[]]);
  assert.equal(hub.messages.length, 1);
});

test('the shipped hub-client.json template loads: per-OS agents, N = 5, 15 s polling, clock name left for H-02', async () => {
  const hub = createFakeHub();
  const m = machine(hub);
  writeFileSync(join(m.projectDir, 'hub-client.json'), readFileSync(new URL('../templates/hub-client.json', import.meta.url)));
  const { loadConfig } = await import('../hub-hook.mjs');
  const env = { ...m.env }; delete env.HUB_AGENT;
  const mac = loadConfig({ env, platform: 'darwin' });
  const win = loadConfig({ env, platform: 'win32' });
  assert.deepEqual([mac.agent, win.agent, mac.recentN, mac.pollMs, mac.clockAgent, mac.handoffTo], ['BlueLake', 'RedStone', 5, 15_000, null, ['RedStone']]);
  assert.equal(loadConfig({ env: { ...env, HUB_CLOCK_AGENT: 'JadeBluff' }, platform: 'darwin' }).clockAgent, 'JadeBluff');
});

test('the CLI still runs when hub-hook.mjs is reached through a symlinked client/ folder', async () => {
  const { spawnSync } = await import('node:child_process');
  const { symlinkSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const m = machine(createFakeHub());
  symlinkSync(join(fileURLToPath(new URL('..', import.meta.url))), join(m.projectDir, 'client'));
  const env = { ...process.env, ...m.env, HUB_TOKEN: '' }; // config error path: prints a context without touching the network
  const r = spawnSync(process.execPath, [join(m.projectDir, 'client', 'hub-hook.mjs'), 'start'], { input: '{}', env, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /HUB_TOKEN/);
});

test('a handoff is presented as a handoff (information), never as an action request needing presented/choice', async () => {
  const hub = createFakeHub();
  await hub.send('BlueLake', handoff({ intent: 'action' }));
  const c = ctx(await machine(hub).run('start'));
  assert.match(c, /｜交接｜/);
  assert.doesNotMatch(c, /handoff\/action/);
  assert.match(c, /不是動作請求/);
  assert.doesNotMatch(c, /presented 1/);
});

test('send/checkpoint accept the JSON as `--json <json>`, so the command starts with node client/hub-hook.mjs (matches the allow rule; no pipe)', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const m = machine(createFakeHub(), { agent: 'BlueLake' });
  const env = { ...process.env, ...m.env, HUB_TOKEN: '' }; // config error stops before any network; we only check parsing
  const hook = fileURLToPath(new URL('../hub-hook.mjs', import.meta.url));
  const ok = spawnSync(process.execPath, [hook, 'send', '--json', '{"to":["RedStone"],"summary":"s","text":"t"}'], { env, encoding: 'utf8', input: '' });
  assert.match(ok.stderr, /HUB_TOKEN/, 'parsed --json and reached config');
  const bad = spawnSync(process.execPath, [hook, 'send', '--json', '{not json'], { env, encoding: 'utf8', input: '' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--json 不是 JSON/);
});

test('a reply to a question is sent before its `answer` control, even when both are queued in the same millisecond', async () => {
  for (let i = 0; i < 20; i++) {
    const hub = createFakeHub();
    const q = await hub.send('BlueLake', handoff({ kind: 'help', intent: 'question' }));
    const win = machine(hub);
    await win.run('start');
    await win.run('send', { replyTo: q.messageId, summary: 'a', text: 'a' });
    assert.deepEqual(hub.messages.slice(1).map((m) => m.topic), ['help', 'control']);
  }
});

// ---- TC-08 steps 2–3 (FR-15 / AC-05.2): the recipient decides; a "question" that asks for changes is an action ----

const DO_IT_RULE = /不論標成 question 或 action.*改檔.*會改變狀態的指令.*push／merge／部署/;

test('start: the operating notes state that any request to change files / run state-changing commands / touch remotes goes through the confirmation card, whatever its intent', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  const c = ctx(await win.run('start'));
  assert.match(c, DO_IT_RULE);
  assert.match(c, /純提問才直接回答/);
  assert.match(c, /不要請寄件方改用 action 重送/);
});

test('read: a question shows the reclassify path (card → presented → wait for choice), not only "answer it"', async () => {
  const hub = createFakeHub();
  const q = await hub.send('BlueLake', handoff({ kind: 'help', intent: 'question', subject: 'TC-08', summary: '測試有沒有過？沒過就幫我修', text: '測試有沒有過？沒過就幫我修' }));
  const win = machine(hub);
  await win.run('start');
  const r = await win.run('read', {}, { args: [String(q.messageId)] });
  assert.equal(r.exitCode, 0, r.stderr);
  assert.match(r.stdout, /這是提問/);
  assert.match(r.stdout, /改檔.*會改變狀態的指令.*push／merge／部署/);
  assert.match(r.stdout, new RegExp(`當成動作請求.*node client/hub-hook\\.mjs presented ${q.messageId}.*choice ${q.messageId} approve\\|reject`));
  assert.match(r.stdout, /不要請寄件方改用 action 重送/);
});

test('start: an unread question asking to merge carries the same reclassify hint next to its full text', async () => {
  const hub = createFakeHub();
  const q = await hub.send('BlueLake', handoff({ kind: 'help', intent: 'question', subject: 'merge', summary: '幫我 merge PR #1', text: '幫我 merge PR #1' }));
  const win = machine(hub);
  const c = ctx(await win.run('start'));
  assert.match(c, new RegExp(`當成動作請求.*presented ${q.messageId}`));
});

test('watch: a question wake line tells the agent a do-it question still needs the confirmation card (one line)', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const p = win.run('watch');
  await win.clock.advance(1000);
  await hub.send('BlueLake', handoff({ intent: 'question', kind: 'help' }));
  const r = await drive(p, win.clock);
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /要你改檔／跑會改狀態的指令／碰遠端就當動作請求：先確認卡→presented/);
  assert.ok(r.stderr.split('\n').length === 1);
});

test('the HubClock path for a reclassified question is unchanged: presented on a question root is a normal presented control', async () => {
  const hub = createFakeHub();
  const q = await hub.send('BlueLake', handoff({ kind: 'help', intent: 'question', summary: '幫我 merge PR #1', text: '幫我 merge PR #1' }));
  const win = machine(hub);
  await win.run('start');
  const r = await win.run('presented', {}, { args: [String(q.messageId)] });
  assert.match(r.stdout, new RegExp(`^已保存 #\\d+（presented，請求 #${q.messageId}）`));
  assert.deepEqual(JSON.parse(hub.messages.at(-1).body_md),
    buildClientControl({ eventType: 'presented', rootMailId: q.messageId, recipientSession: 'sess-1', agent: 'RedStone' }));
});

// ---- L-00 display: replies and HubClock notices (delivery-MVP 已知問題 #44 #59 #68 #72) ----

/** The exact control HubClock (ops/lifecycle buildResult) publishes into the root thread. */
async function hubClockResult(hub, root, { status, kind = 'action', reason = null }) {
  const control = {
    v: 1, event_type: 'result', root_mail_id: root.messageId, kind, status, requester: 'BlueLake',
    recipient_agent: 'RedStone', recipient_session: 'sess-1', deadline_at: null,
    decided_at: '2026-11-18T01:30:00.000000Z', decided_by: 'RedStone', decision_mail_id: null, reason,
    text: resultText(status, reason),
  };
  return hub.client('JadeBluff').sendControl({
    to: ['BlueLake', 'RedStone'], subject: `[HubClock] ${status}｜#${root.messageId}`, threadId: root.threadId,
    control, idempotencyKey: '00000000-0000-4000-a000-000000000001',
  });
}

test('L-00: a reply in a thread is labelled 回覆 (no kind/intent) in start, inbox and the wake line', async () => {
  const hub = createFakeHub();
  const root = await hub.send('RedStone', handoff({ to: ['BlueLake'], kind: 'help', intent: 'question', subject: '求助' }));
  // A reply that (like #44/#59) carries the envelope's default intent `action`.
  const reply = await hub.send('RedStone', handoff({ to: ['BlueLake'], kind: 'task', subject: 'Re: 求助', threadId: root.threadId }));
  const mac = machine(hub, { agent: 'BlueLake' });
  const c = ctx(await mac.run('start'));
  assert.match(c, new RegExp(`#${reply.messageId}｜[^\\n]*｜回覆｜主旨：Re: 求助`));
  assert.doesNotMatch(c, /task\/action/);

  const hub2 = createFakeHub();
  const mac2 = machine(hub2, { agent: 'BlueLake' });
  await mac2.run('start');
  const r2 = await hub2.send('RedStone', handoff({ to: ['BlueLake'], kind: 'help', intent: 'question', subject: '求助' }));
  const rep2 = await hub2.send('RedStone', handoff({ to: ['BlueLake'], kind: 'help', subject: 'Re: 求助', threadId: r2.threadId }));
  const inbox = (await mac2.run('inbox')).stdout;
  assert.match(inbox, new RegExp(`#${rep2.messageId}｜[^\\n]*｜回覆｜`));
  assert.doesNotMatch(inbox, /help\/action/);
  assert.match(inbox, /help\/question/, 'the root request keeps its kind/intent');

  const hub3 = createFakeHub();
  const mac3 = machine(hub3, { agent: 'BlueLake' });
  await mac3.run('start');
  const p = mac3.run('watch');
  await mac3.clock.advance(1000);
  await hub3.send('RedStone', handoff({ to: ['BlueLake'], kind: 'help', subject: 'Re: x', threadId: 'thread-of-some-root' }));
  const w = await drive(p, mac3.clock);
  assert.match(w.stderr, /｜回覆｜/);
  assert.doesNotMatch(w.stderr, /help\/action/);
});

test('L-00: a HubClock result shows as 「HubClock 通知：<事件>」 with the first line of its text as summary, never undefined', async () => {
  const hub = createFakeHub();
  const root = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '合併 PR' }));
  const res = await hubClockResult(hub, root, { status: 'expired' });
  const mac = machine(hub, { agent: 'BlueLake' });
  const c = ctx(await mac.run('start'));
  assert.match(c, new RegExp(`#${res.messageId}｜[^\\n]*｜HubClock 通知：已逾時｜`));
  assert.match(c, new RegExp(`摘要：${resultText('expired')}`));
  assert.doesNotMatch(c, /undefined/);

  const hub2 = createFakeHub();
  const mac2 = machine(hub2, { agent: 'BlueLake' });
  await mac2.run('start');
  const p = mac2.run('watch');
  await mac2.clock.advance(1000);
  const q = await hub2.send('BlueLake', handoff({ to: ['RedStone'], kind: 'help', intent: 'question', subject: '問' }));
  await hubClockResult(hub2, q, { status: 'unanswered', kind: 'question' });
  const w = await drive(p, mac2.clock);
  assert.match(w.stderr, /HubClock 通知：未回答/);
  assert.match(w.stderr, /24 小時內沒有回答/);
  assert.doesNotMatch(w.stderr, /undefined/);
  const inbox = (await mac2.run('inbox')).stdout;
  assert.doesNotMatch(inbox, /undefined|action\/|question\//);
});

// ---- L-06 auto mode (TC-15) ----
import { buildClientControl as bcc } from '../../ops/lifecycle/protocol.mjs';

/** What HubClock (JadeBluff) publishes; the real producer is ops/lifecycle (auto-mode.test.mjs). */
function clockResult(hub, to, threadId, control) {
  return hub.client('JadeBluff').sendControl({ to, subject: `[HubClock] ${control.status}`, threadId, control: { v: 1, event_type: 'result', ...control }, idempotencyKey: `k-${hub.messages.length + 1}` });
}

test('auto on / off: send the L-06 control to HubClock unvalidated (HubClock judges); every command is a new record', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start', { session_id: 's-9' });
  const on = await win.run('auto', {}, { args: ['on', '--for', 'BlueLake', '--minutes', '90'] });
  assert.equal(on.exitCode, 0);
  assert.match(on.stdout, /^已保存 #\d+（auto on：對 BlueLake，90 分鐘）/);
  assert.match(on.stdout, /HubClock/);
  await win.run('auto', {}, { args: ['on', '--for', 'BlueLake', '--minutes', '300'] }); // HubClock will reject; client does not pre-judge
  await win.run('auto', {}, { args: ['on'] }); // no target: also HubClock's call (E-AUTO)
  await win.run('auto', {}, { args: ['off'] });
  const controls = hub.messages.filter((m) => m.topic === 'control').map((m) => ({ to: m.to, body: JSON.parse(m.body_md) }));
  assert.deepEqual(controls.map((c) => c.body), [
    bcc({ eventType: 'auto.on', recipientSession: 's-9', agent: 'RedStone', recipientAgent: 'RedStone', target: 'BlueLake', minutes: 90 }),
    bcc({ eventType: 'auto.on', recipientSession: 's-9', agent: 'RedStone', recipientAgent: 'RedStone', target: 'BlueLake', minutes: 300 }),
    bcc({ eventType: 'auto.on', recipientSession: 's-9', agent: 'RedStone', recipientAgent: 'RedStone' }),
    bcc({ eventType: 'auto.off', recipientSession: 's-9', agent: 'RedStone' }),
  ]);
  assert.ok(controls.every((c) => c.to.length === 1 && c.to[0] === 'JadeBluff'));
});

test('auto: usage errors and a missing clock_agent never send anything', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  assert.match((await win.run('auto', {}, { args: [] })).stderr, /用法/);
  assert.match((await win.run('auto', {}, { args: ['done', '1', 'maybe'] })).stderr, /用法/);
  assert.equal(hub.messages.filter((m) => m.topic === 'control').length, 0);
});

test('auto check: auto_approved from HubClock for this request → exit 0 "可直接執行"', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const req = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '跑測試' }));
  await clockResult(hub, ['BlueLake', 'RedStone'], req.threadId, { kind: 'action', status: 'auto_approved', root_mail_id: req.messageId, recipient_agent: 'RedStone', requester: 'BlueLake' });
  await win.run('read', {}, { args: [String(req.messageId)] });
  const r = await win.run('auto', {}, { args: ['check', String(req.messageId)] });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /可直接執行/);
  assert.match(r.stdout, new RegExp(`auto done ${req.messageId} succeeded\\|failed`));
});

test('auto check: no grant for this sender → exit 3 at once (card); an approval for someone else does not count', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  const req = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '跑測試', to: ['RedStone', 'GreenHill'] }));
  await clockResult(hub, ['BlueLake', 'RedStone'], req.threadId, { kind: 'action', status: 'auto_approved', root_mail_id: req.messageId, recipient_agent: 'GreenHill', requester: 'BlueLake' });
  await win.run('read', {}, { args: [String(req.messageId)] });
  const r = await win.run('auto', {}, { args: ['check', String(req.messageId)] });
  assert.equal(r.exitCode, 3);
  assert.match(r.stdout, /確認卡/);
});

test('auto check: a grant covers the sender but HubClock has not decided yet → waits, then falls back to the card (fail-closed)', async () => {
  const clock = new FakeClock(Date.parse('2026-11-18T01:00:00Z'));
  const hub = createFakeHub({ clock });
  const win = machine(hub, { clock });
  await win.run('start');
  await clockResult(hub, ['RedStone', 'BlueLake'], 'grant-thread', { kind: 'auto', status: 'auto_on', grant_key: 'grant:1', recipient_agent: 'RedStone', target: 'BlueLake', minutes: 60, start_at: '2026-11-18T01:00:00.000000Z', end_at: '2026-11-18T02:00:00.000000Z' });
  await clock.advance(1000);
  const req = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '跑測試' }));
  await win.run('read', {}, { args: [String(req.messageId)] });
  const p = win.run('auto', {}, { args: ['check', String(req.messageId)] });
  let settled = false; p.then(() => { settled = true; });
  const step = async (ms) => { for (let t = 0; t < ms; t += 250) { await clock.advance(250); await new Promise((r) => setImmediate(r)); } };
  await step(10_000);
  assert.equal(settled, false, 'waits for HubClock while a grant covers the sender');
  await clockResult(hub, ['BlueLake', 'RedStone'], req.threadId, { kind: 'action', status: 'auto_approved', root_mail_id: req.messageId, recipient_agent: 'RedStone', requester: 'BlueLake' });
  await step(20_000);
  const r = await p;
  assert.equal(r.exitCode, 0);

  const req2 = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '再跑一次' }));
  await win.run('read', {}, { args: [String(req2.messageId)] });
  const p2 = win.run('auto', {}, { args: ['check', String(req2.messageId)] });
  await step(40_000);
  const r2 = await p2;
  assert.equal(r2.exitCode, 3);
  assert.match(r2.stdout, /HubClock 尚未核准/);
});

test('auto check: an ended grant does not make the client wait; Hub unreachable → card', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  await clockResult(hub, ['RedStone', 'BlueLake'], 'g', { kind: 'auto', status: 'auto_on', grant_key: 'grant:1', recipient_agent: 'RedStone', target: 'BlueLake', start_at: '2026-01-01T00:00:00.000000Z', end_at: '2099-01-01T00:00:00.000000Z' });
  await clockResult(hub, ['RedStone', 'BlueLake'], 'g', { kind: 'auto', status: 'auto_ended', grant_key: 'grant:1', recipient_agent: 'RedStone', target: 'BlueLake', ended_by: 'closed', ended_at: '2026-01-01T00:00:01.000000Z' });
  const req = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '跑測試' }));
  await win.run('read', {}, { args: [String(req.messageId)] });
  const r = await win.run('auto', {}, { args: ['check', String(req.messageId)] });
  assert.equal(r.exitCode, 3);
  hub.down();
  const r2 = await win.run('auto', {}, { args: ['check', String(req.messageId)] });
  assert.equal(r2.exitCode, 3);
  assert.match(r2.stdout, /確認卡/);
});

test('auto done: reports auto.executed with outcome and reason on the request thread (AC-07.8)', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start', { session_id: 's-9' });
  const req = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '讀檔' }));
  await win.run('read', {}, { args: [String(req.messageId)] });
  const r = await win.run('auto', {}, { args: ['done', String(req.messageId), 'failed', 'ENOENT:', 'no-such-file.txt'] });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /auto done failed/);
  const c = hub.messages.filter((m) => m.topic === 'control').at(-1);
  assert.deepEqual(JSON.parse(c.body_md), bcc({ eventType: 'auto.executed', rootMailId: req.messageId, recipientSession: 's-9', agent: 'RedStone', outcome: 'failed', reason: 'ENOENT: no-such-file.txt' }));
  assert.equal(c.thread_id, req.threadId);
});

test('an action card tells the agent to try `auto check` first and never to run `auto on` for the user', async () => {
  const hub = createFakeHub();
  const req = await hub.send('BlueLake', handoff({ kind: 'task', intent: 'action', subject: '跑測試' }));
  const win = machine(hub);
  const r = await win.run('read', {}, { args: [String(req.messageId)] });
  assert.match(r.stdout, new RegExp(`auto check ${req.messageId}`));
  const s = ctx(await win.run('start'));
  assert.match(s, /auto on.*使用者本人/);
});

test('L-02 順手修: an auto-mode notice names the pair (target → recipient), never "#null"', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  const on = await clockResult(hub, ['RedStone', 'BlueLake'], 'g', { kind: 'auto', status: 'auto_on', root_mail_id: null, grant_key: 'grant:1', recipient_agent: 'RedStone', target: 'BlueLake', text: 'auto mode 已開啟：RedStone 對 BlueLake，60 分鐘。' });
  const r = await win.run('read', {}, { args: [String(on.messageId)] });
  assert.doesNotMatch(r.stdout, /#null/);
  assert.match(r.stdout, /BlueLake → RedStone 的 auto mode/);
  assert.match(r.stdout, /HubClock 通知：auto mode 已開啟/);
  const rej = await clockResult(hub, ['RedStone'], 'g2', { kind: 'auto', status: 'auto_rejected', root_mail_id: null, recipient_agent: 'RedStone', target: null, error_code: 'E-AUTO', text: '必須指定對象。' });
  const r2 = await win.run('read', {}, { args: [String(rej.messageId)] });
  assert.doesNotMatch(r2.stdout, /#null|null →/);
  assert.match(r2.stdout, /（未指定） → RedStone 的 auto mode/);
});

// ---- L-02b: handoff / decision are CC'd to the memory bridge (the only writer into Hindsight) ----
test('L-02b: with memory_agent set, handoff, decision and checkpoint CC the bridge once; help/task/replies do not', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  writeFileSync(join(win.projectDir, 'hub-client.json'), JSON.stringify({ ...CONFIG, memory_agent: 'AmberCove' }));
  await win.run('start', { session_id: 's-1' });
  const send = (o) => win.run('send', o);
  assert.match((await send({ to: ['BlueLake'], subject: '交接', kind: 'handoff', summary: 's', text: '交接原文' })).stdout, /已保存/);
  assert.match((await send({ to: ['BlueLake'], subject: '決策', kind: 'decision', intent: 'action', summary: 's', text: '決策原文' })).stdout, /已保存/);
  await send({ to: ['BlueLake'], subject: '求助', kind: 'help', intent: 'question', summary: 's', text: '求助' });
  await win.run('checkpoint', { summary: '進度', text: '交接 checkpoint 原文' });
  const ccOf = (text) => hub.messages.find((m) => m.topic !== 'control' && JSON.parse(m.body_md).text === text)?.cc ?? null;
  assert.deepEqual(ccOf('交接原文'), ['AmberCove']);
  assert.deepEqual(ccOf('決策原文').sort(), ['AmberCove', 'JadeBluff'].sort()); // decision/action is also a HubClock request
  assert.ok(!ccOf('求助').includes('AmberCove'));
  assert.deepEqual(ccOf('交接 checkpoint 原文'), ['AmberCove']);
  assert.equal(hub.messages.filter((m) => (m.cc ?? []).includes('AmberCove')).length, 3); // one message each: no second write
});

test('start: missing memory_agent warns once per session without blocking start', async () => {
  const win = machine(createFakeHub());
  const first = await win.run('start', { session_id: 'missing-memory' });
  assert.equal(first.exitCode, 0);
  assert.match(JSON.parse(first.stdout).systemMessage ?? '', /hub-client\.json.*memory_agent/);
  assert.match(ctx(first), /沒有給你的新項目/);

  const resumed = await win.run('start', { session_id: 'missing-memory', source: 'resume' });
  assert.equal(JSON.parse(resumed.stdout).systemMessage, undefined);
  const next = await win.run('start', { session_id: 'another-session' });
  assert.match(JSON.parse(next.stdout).systemMessage ?? '', /memory_agent/);
});

test('start: configured memory_agent suppresses the warning', async () => {
  const win = machine(createFakeHub());
  writeFileSync(join(win.projectDir, 'hub-client.json'), JSON.stringify({ ...CONFIG, memory_agent: 'AmberCove' }));
  const result = await win.run('start');
  assert.equal(result.exitCode, 0);
  assert.equal(JSON.parse(result.stdout).systemMessage, undefined);
});

test('L-02b: handoffs still save without CC when memory_agent is missing', async () => {
  const hub = createFakeHub();
  const win = machine(hub);
  await win.run('start');
  await win.run('send', { to: ['BlueLake'], subject: '交接', kind: 'handoff', summary: 's', text: '無 bridge' });
  const m = hub.messages.find((x) => x.topic === 'handoff');
  assert.deepEqual(m.cc ?? [], []);
});

test('L-05: agent writes a decision -> saved as draft', async () => {
  const hub = createFakeHub();
  const mac = machine(hub, { agent: 'BlueLake' });
  const r = await mac.run('send', {
    to: ['RedStone'],
    subject: '決策：登入改用 OAuth',
    kind: 'decision',
    summary: '改用 Discord OAuth',
    text: '決策全文：登入頁改用 Discord OAuth 驗證身分。',
  });
  assert.equal(r.exitCode, 0, r.stderr);
  assert.match(r.stdout, /^已保存 #\d+（決策草稿給 RedStone）/);
  const m = hub.messages.find((x) => x.topic === 'decision');
  assert.ok(m, 'message stored under decision topic');
  assert.equal(JSON.parse(m.body_md).kind, 'decision');
});

test('L-05 / SR-DEC-04: start displays drafts and confirmed decisions separately with status (AC-11.4)', async () => {
  const hub = createFakeHub();
  // 1. One draft decision
  await hub.client('BlueLake').sendItem({
    to: ['RedStone'],
    subject: '決策：登入改用 OAuth',
    kind: 'decision',
    summary: '改用 Discord OAuth',
    text: '決策全文：登入改用 Discord OAuth',
    sourceSession: 's1',
  });
  // 2. One confirmed decision + its confirmation record
  const dec2 = await hub.client('RedStone').sendItem({
    to: ['BlueLake'],
    subject: '決策：資料庫用 Postgres',
    kind: 'decision',
    summary: '採用 Postgres 向量庫',
    text: '決策全文：採用 Postgres',
    sourceSession: 's1',
  });
  await hub.client('HubBot').callTool('send_message', {
    sender_name: 'HubBot',
    to: ['RedStone'],
    subject: `[決策已確認] #${dec2.messageId}`,
    topic: 'decision',
    thread_id: String(dec2.messageId),
    body_md: JSON.stringify({
      v: 1,
      kind: 'decision_status',
      draft_mail_id: dec2.messageId,
      status: 'confirmed',
      decided_by: 'YUI',
      decided_at: '2026-11-20T03:00:00.000Z',
    }),
  });

  const win = machine(hub, { agent: 'RedStone' });
  const c = ctx(await win.run('start'));
  assert.match(c, /專案決策（已確認與草稿分開列）：/);
  assert.match(c, /已確認決策（正式）：/);
  assert.match(c, /#2.*決策：資料庫用 Postgres.*確認者：YUI/);
  assert.match(c, /草稿決策（待確認）：/);
  assert.match(c, /#1.*決策：登入改用 OAuth.*狀態：草稿，待確認/);
});

import { createMailClient } from '../mail-client.mjs';
import { fakeFetch, handshake, toolResult } from './helpers/fakes.mjs';
test('checkpoint keeps malformed Mail evidence queued, then retries the same key without claiming agent pickup', async () => {
  const hub = createFakeHub();
  const m = machine(hub);
  let valid = false;
  const fetch = fakeFetch(rpc => handshake(rpc) ?? toolResult(rpc.id, valid
    ? { message_id: 42, thread_id: rpc.params.arguments.thread_id, idempotent_replay: true }
    : { status: 'queued', message_id: 42 }));
  const real = createMailClient({ url: 'https://hub.test/mcp/', token: 'test-device-token',
    senderToken: 'test-sender', projectKey: CONFIG.project_key, agentName: 'RedStone', fetch });
  const createClient = () => ({ ...hub.client('RedStone'), sendItem: real.sendItem });
  const first = await m.run('checkpoint', { summary: 's', text: 'handoff unchanged' }, { createClient });
  assert.equal(first.exitCode, 1);
  assert.match(first.stderr, /保存結果未確認/);
  assert.equal(outbox(m).length, 1);
  const pending = JSON.parse(readFileSync(join(m.dataDir, 'outbox', outbox(m)[0]), 'utf8'));
  assert.equal(pending.delivery, 'unconfirmed');
  valid = true;
  const second = await m.run('stop', { stop_hook_active: true }, { createClient });
  assert.equal(outbox(m).length, 0);
  assert.doesNotMatch(JSON.stringify(second), /agent 已接手/);
  const sends = fetch.calls.filter(c => c.rpc.method === 'tools/call');
  assert.equal(sends.length, 2);
  assert.deepEqual(sends[0].rpc.params, sends[1].rpc.params);
  assert.equal(sends[0].headers.authorization, 'Bearer test-device-token');
  assert.equal(sends[0].rpc.params.arguments.sender_token, 'test-sender');
});

test('presented retains an uncertain control and resends the identical record without inventing approval', async () => {
  const hub = createFakeHub();
  const root = await hub.send('BlueLake', handoff({ intent: 'question' }));
  const m = machine(hub);
  await m.run('read', {}, { args: [String(root.messageId)] });
  let valid = false;
  const fetch = fakeFetch(rpc => handshake(rpc) ?? toolResult(rpc.id, valid
    ? {message_id:42,thread_id:rpc.params.arguments.thread_id,idempotent_replay:true}
    : {status:'queued',message_id:42}));
  const real = createMailClient({url:'https://hub.test/mcp/', token:'fixture-device',
    senderToken:'test-sender',projectKey:CONFIG.project_key,agentName:'RedStone',fetch});
  const createClient = () => ({...hub.client('RedStone'),sendControl:real.sendControl});
  const first = await m.run('presented', {}, {args:[String(root.messageId)],createClient});
  assert.equal(first.exitCode, 1);
  assert.match(first.stderr, /保存結果未確認/);
  assert.equal(outbox(m).length, 1);
  const pending = JSON.parse(readFileSync(join(m.dataDir,'outbox',outbox(m)[0]),'utf8'));
  assert.equal(pending.delivery, 'unconfirmed');
  valid = true;
  await m.run('stop', {stop_hook_active:true}, {createClient});
  assert.equal(outbox(m).length, 0);
  const sends = fetch.calls.filter(c => c.rpc.method === 'tools/call');
  assert.equal(sends.length, 2);
  assert.deepEqual(sends[0].rpc.params, sends[1].rpc.params);
  const args = sends[0].rpc.params.arguments;
  assert.equal(sends[0].headers.authorization, 'Bearer fixture-device');
  assert.equal(args.sender_token, 'test-sender');
  assert.equal(args.topic, 'control');
  assert.deepEqual(args.to, ['JadeBluff']);
  const body = JSON.parse(args.body_md);
  assert.equal(body.event_type, 'presented');
  assert.equal(body.root_mail_id, root.messageId);
  assert.equal(body.choice, undefined);
});
