// node --test spikes/h04a/test/
// Contract of the spike watcher (fake Hub event = a file in <state>/inbox/*.evt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WATCH = join(dirname(fileURLToPath(import.meta.url)), '..', 'watch.ts');

function freshState() {
  const dir = mkdtempSync(join(tmpdir(), 'h04a-'));
  mkdirSync(join(dir, 'inbox'));
  return dir;
}

function runWatch(state: string, env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [WATCH], {
    env: { ...process.env, H04A_STATE: state, H04A_POLL_MS: '50', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(JSON.stringify({ session_id: 's1', hook_event_name: 'SessionStart' }));
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>((res) => child.on('exit', (code, signal) => res({ code, signal, get stdout() { return stdout; }, get stderr() { return stderr; } })));
  return { child, done };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('new event file wakes Claude: exit 2 with the event id on stderr, stdout empty', async () => {
  const state = freshState();
  const { done } = runWatch(state);
  await sleep(200);
  writeFileSync(join(state, 'inbox', 'evt-001.evt'), '');
  const r = await done;
  assert.equal(r.code, 2);
  assert.match(r.stderr, /HUB-EVENT ids=evt-001/);
  assert.equal(r.stdout, '');
});

test('event is moved to staging before waking (not re-delivered by the next watcher)', async () => {
  const state = freshState();
  const { done } = runWatch(state);
  writeFileSync(join(state, 'inbox', 'evt-002.evt'), '');
  await done;
  assert.deepEqual(readdirSync(join(state, 'inbox')), []);
  assert.ok(existsSync(join(state, 'staged', 'evt-002.evt')));
});

test('events already waiting are delivered together in one wake', async () => {
  const state = freshState();
  writeFileSync(join(state, 'inbox', 'a.evt'), '');
  writeFileSync(join(state, 'inbox', 'b.evt'), '');
  const r = await runWatch(state).done;
  assert.equal(r.code, 2);
  assert.match(r.stderr, /HUB-EVENT ids=a,b/);
});

test('stdout-only event writes the wake text to stdout and nothing to stderr', async () => {
  const state = freshState();
  writeFileSync(join(state, 'inbox', 'c.evt'), 'stdout-only');
  const r = await runWatch(state).done;
  assert.equal(r.code, 2);
  assert.equal(r.stderr, '');
  assert.match(r.stdout, /HUB-EVENT ids=c/);
});

test('a second watcher exits 0 while the first one is alive (single watcher per state dir)', async () => {
  const state = freshState();
  const first = runWatch(state);
  await sleep(200);
  const second = await runWatch(state).done;
  assert.equal(second.code, 0);
  first.child.kill('SIGTERM');
  await first.done;
});

test('stale lock from a dead process does not block a new watcher', async () => {
  const state = freshState();
  writeFileSync(join(state, 'watch.lock'), '999999');
  const { done } = runWatch(state);
  writeFileSync(join(state, 'inbox', 'd.evt'), '');
  const r = await done;
  assert.equal(r.code, 2);
});

test('self-expiry exits 2 with a re-arm notice (never silently stops polling)', async () => {
  const state = freshState();
  const r = await runWatch(state, { H04A_MAX_MS: '300' }).done;
  assert.equal(r.code, 2);
  assert.match(r.stderr, /WATCHER-EXPIRED/);
});

test('every lifecycle step is logged to events.log as JSON lines', async () => {
  const state = freshState();
  writeFileSync(join(state, 'inbox', 'e.evt'), '');
  await runWatch(state).done;
  const evs = readFileSync(join(state, 'events.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).ev);
  assert.deepEqual(evs, ['arm', 'detect', 'exit']);
});

test('orphaned watcher (its Claude process died) exits 0 and leaves events for the next session', async () => {
  const state = freshState();
  // A stand-in "Claude" process that starts the watcher and is then SIGKILLed.
  const parent = spawn(process.execPath, ['-e', `
    const { spawn } = require('node:child_process');
    const w = spawn(process.execPath, [${JSON.stringify(WATCH)}], { stdio: ['pipe', 'ignore', 'ignore'] });
    w.stdin.end('{}'); console.log(w.pid); setInterval(() => {}, 1000);`],
    { env: { ...process.env, H04A_STATE: state, H04A_POLL_MS: '50' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const watcherPid = Number(await new Promise((r) => parent.stdout.once('data', (d) => r(String(d).trim()))));
  await sleep(300);
  parent.kill('SIGKILL');
  await sleep(500);
  writeFileSync(join(state, 'inbox', 'late.evt'), '');
  await sleep(500);
  let watcherAlive = true;
  try { process.kill(watcherPid, 0); } catch { watcherAlive = false; }
  assert.equal(watcherAlive, false, 'watcher should have exited');
  assert.deepEqual(readdirSync(join(state, 'inbox')), ['late.evt']);
  const evs = readFileSync(join(state, 'events.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(evs.some((e) => e.ev === 'orphan'), 'orphan exit is logged');
});
