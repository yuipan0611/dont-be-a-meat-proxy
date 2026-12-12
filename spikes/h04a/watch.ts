#!/usr/bin/env node
// H-04a spike watcher. Run by Claude Code as an `asyncRewake` command hook.
// Fake Hub: an event is a file <state>/inbox/<id>.evt. On new events the watcher
// stages them, prints a wake notice, and exits 2 so Claude Code wakes the session.
// Env: H04A_STATE (default: <script dir>/sandbox/state), H04A_POLL_MS (default 200),
//      H04A_MAX_MS (self-expiry; default 55 min, mirrors SDS CLI-02).
import { readdirSync, mkdirSync, renameSync, readFileSync, writeFileSync, appendFileSync, unlinkSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const state = process.env.H04A_STATE || join(dirname(fileURLToPath(import.meta.url)), 'sandbox', 'state');
const pollMs = Number(process.env.H04A_POLL_MS || 200);
const maxMs = Number(process.env.H04A_MAX_MS || 55 * 60 * 1000);
const inbox = join(state, 'inbox');
const staged = join(state, 'staged');
const lockFile = join(state, 'watch.lock');
mkdirSync(inbox, { recursive: true });
mkdirSync(staged, { recursive: true });

const log = (ev: string, extra: Record<string, unknown> = {}) =>
  appendFileSync(join(state, 'events.log'), JSON.stringify({ t: Date.now(), ev, pid: process.pid, ...extra }) + '\n');

function readHookInput() {
  try { return JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e.code === 'EPERM'; }
}

function takeLock() {
  if (existsSync(lockFile)) {
    const pid = Number(readFileSync(lockFile, 'utf8'));
    if (pid && pid !== process.pid && alive(pid)) return false;
  }
  writeFileSync(lockFile, String(process.pid));
  return true;
}

function releaseLock() {
  try { if (Number(readFileSync(lockFile, 'utf8')) === process.pid) unlinkSync(lockFile); } catch {}
}

function finish(code: number, text: string, toStdout = false) {
  releaseLock();
  log('exit', { code });
  if (text) (toStdout ? process.stdout : process.stderr).write(text + '\n');
  process.exitCode = code;
  clearInterval(timer);
}

const input = readHookInput();
if (!takeLock()) {
  log('skip', { reason: 'watcher already running', hook: input.hook_event_name });
  process.exit(0);
}
log('arm', { hook: input.hook_event_name, session: input.session_id, transcript: input.transcript_path });

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => { releaseLock(); log('signal', { sig }); process.exit(128 + 15); });
}

const started = Date.now();
// If Claude Code dies without signalling us (SIGKILL / crash), we get re-parented.
// An orphan must not consume events: they belong to the next session.
const parentPid = process.ppid;
function tick() {
  // ppid change = POSIX re-parenting; !alive(parentPid) also covers Windows, which never re-parents.
  if (process.ppid !== parentPid || !alive(parentPid)) {
    releaseLock();
    log('orphan', { parentPid, newPpid: process.ppid });
    process.exitCode = 0;
    clearInterval(timer);
    return;
  }
  const files = readdirSync(inbox).filter((f) => f.endsWith('.evt')).sort();
  if (files.length) {
    const ids = files.map((f) => f.slice(0, -4));
    const stdoutOnly = files.some((f) => readFileSync(join(inbox, f), 'utf8').includes('stdout-only'));
    for (const f of files) renameSync(join(inbox, f), join(staged, f));
    log('detect', { ids });
    finish(2, `HUB-EVENT ids=${ids.join(',')} — spike test event. Reply with exactly one line: ACK ${ids.join(',')}`, stdoutOnly);
    return;
  }
  if (Date.now() - started >= maxMs) {
    finish(2, 'WATCHER-EXPIRED — the Hub watcher stopped after its time limit; reply with exactly: ACK rearm');
  }
}
const timer = setInterval(tick, pollMs);
tick();
