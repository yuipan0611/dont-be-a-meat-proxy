#!/usr/bin/env python3
"""H-04a spike driver: runs a real *interactive* Claude Code session in a pseudo-terminal
inside spikes/h04a/sandbox, plays the three scenarios, and leaves raw timings in
sandbox/state/events.log (+ tty.log). The keystrokes here only drive the test harness
(they stand in for YUI typing); the wake itself comes from the asyncRewake hook.

Usage: python3 driver.py <scenario> [repeats]
  scenarios: idle | answering | tool | multi | stdout | expiry | close-exit | close-term | close-kill | probe
"""
import json, os, pty, re, select, signal, struct, fcntl, termios, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
SANDBOX = os.path.join(HERE, os.environ.get('H04A_SANDBOX', 'sandbox'))  # state always lives in sandbox/state
STATE = os.path.join(HERE, 'sandbox', 'state')
LOG = os.path.join(STATE, 'events.log')
os.makedirs(STATE, exist_ok=True)

def now(): return int(time.time() * 1000)

def events():
    if not os.path.exists(LOG): return []
    with open(LOG) as f: return [json.loads(l) for l in f if l.strip()]

def mark(ev, **kw):
    with open(LOG, 'a') as f: f.write(json.dumps({'t': now(), 'ev': ev, **kw}) + '\n')

def wait_for(pred, timeout=180, after=0):
    end = time.time() + timeout
    while time.time() < end:
        for e in events():
            if e['t'] >= after and pred(e): return e
        time.sleep(0.1)
    return None

def clean_env(extra):
    env = {k: v for k, v in os.environ.items()
           if not (k.startswith('ORCA_') or k.startswith('CLAUDE_CODE_') or k in ('CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT'))}
    env['TERM'] = 'xterm-256color'
    env.update(extra)
    return env

class Session:
    def __init__(self, extra_args=(), extra_env=None):
        self.master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 50, 140, 0, 0))
        self.proc = subprocess.Popen(['claude', *extra_args], cwd=SANDBOX, stdin=slave, stdout=slave, stderr=slave,
                                     env=clean_env(extra_env or {}), start_new_session=True)
        os.close(slave)
        self.buf = ''
        self.tty = open(os.path.join(STATE, 'tty.log'), 'a')
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        while True:
            try:
                r, _, _ = select.select([self.master], [], [], 0.5)
                if r:
                    d = os.read(self.master, 65536).decode('utf8', 'replace')
                    if not d: break
                    self.buf += d; self.tty.write(d); self.tty.flush()
            except OSError: break

    def screen(self, n=3000):
        return re.sub(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[=>()][0-9A-B]?', '', self.buf[-n:])

    def type(self, text):
        for ch in text:
            os.write(self.master, ch.encode()); time.sleep(0.01)
        time.sleep(0.3)
        os.write(self.master, b'\r')

    def close_exit(self):
        self.type('/exit')
        time.sleep(3)
        if 'Exitandstoptasks' in self.screen(3000).replace(' ', ''):
            print('!! exit dialog (background tasks): choosing "Exit and stop tasks"')
            os.write(self.master, b'\r')

def start(extra_args=(), extra_env=None):
    t = now()
    s = Session(extra_args, extra_env)
    for _ in range(60):
        time.sleep(1)
        scr = s.screen()
        flat = scr.replace(' ', '')
        if 'externalCLAUDE.mdfileimports' in flat and not getattr(s, 'ext_done', False):
            print('!! external-import dialog: choosing the default "No, disable external imports"')
            s.ext_done = True; os.write(s.master, b'\r'); time.sleep(2)
        elif re.search(r'trust(this|thefiles)', flat, re.I) and not getattr(s, 'trust_done', False):
            print('!! workspace trust prompt shown — answering it in the test session')
            s.trust_done = True; os.write(s.master, b'\r'); time.sleep(2)
        if wait_for(lambda e: e.get('hook') == 'SessionStart', timeout=0.1, after=t): break
    arm = wait_for(lambda e: e['ev'] == 'arm', timeout=30, after=t)
    print('session started; watcher armed:', bool(arm))
    time.sleep(3)
    return s, t

def prompt_and_wait(s, text, timeout=180):
    t = now(); s.type(text)
    stop = wait_for(lambda e: e.get('hook') == 'Stop', timeout=timeout, after=t)
    return stop

def trigger(i, mode=''):
    subprocess.run(['node', os.path.join(HERE, 'trigger.mjs'), i, *([mode] if mode else [])], check=True)

def wait_ack(trigger_t, timeout=180):
    """The wake turn ends with a Stop hook. Returns that Stop event (or None)."""
    return wait_for(lambda e: e.get('hook') == 'Stop', timeout=timeout, after=trigger_t)

def run(scenario, repeats):
    tag = f'{scenario}-{time.strftime("%H%M%S")}'
    extra = ['--allowedTools', 'Bash(node:*)'] if scenario == 'tool' else []
    env = {'H04A_MAX_MS': '20000'} if scenario == 'expiry' else {}
    mark('scenario', name=scenario, tag=tag)
    s, _ = start(extra, env)
    prompt_and_wait(s, 'Reply with exactly: ready')
    time.sleep(3)
    for i in range(repeats):
        eid = f'{tag}-{i+1}'
        if scenario in ("idle", "orphan"):
            time.sleep(5); t = now(); trigger(eid)
        elif scenario == 'stdout':
            time.sleep(5); t = now(); trigger(eid, 'stdout-only')
        elif scenario == 'answering':
            s.type('Without using any tools, write a 500-word story about a lighthouse keeper.')
            if not wait_for(lambda e: e.get('hook') == 'UserPromptSubmit', timeout=30, after=now() - 2000): print('no UserPromptSubmit seen')
            time.sleep(4); t = now(); trigger(eid)
        elif scenario == 'tool':
            s.type('Run this exact Bash command in the foreground (do not use run_in_background): node ../long-task.mjs 45 — then reply with exactly: slept')
            pre = wait_for(lambda e: e.get('hook') == 'PreToolUse', timeout=60, after=now() - 1000)
            print('tool started:', bool(pre)); time.sleep(3); t = now(); trigger(eid)
        elif scenario == 'multi':
            time.sleep(5); t = now()
            trigger(eid + 'a'); time.sleep(0.05); trigger(eid + 'b')   # burst
            time.sleep(1.0); trigger(eid + 'c')                         # one more while waking
            time.sleep(1.0); trigger(eid + 'd')
        elif scenario == 'hooktimeout':
            t = now(); time.sleep(50)
            mark('measure-start', id=eid, scenario=scenario); mark('measure-end', id=eid); continue
        elif scenario == 'expiry':
            t = now()
            got = wait_for(lambda e: e['ev'] == 'detect' or (e['ev'] == 'exit' and e.get('code') == 2), timeout=60, after=t)
            print('expiry exit seen:', got)
        mark('measure-start', id=eid, scenario=scenario)
        # wait until every turn caused by this step has finished (answer turn and/or wake turn)
        deadline = time.time() + (60 if scenario == "orphan" else 240)
        while time.time() < deadline:
            time.sleep(2)
            evs = [e for e in events() if e['t'] >= t]
            stops = [e for e in evs if e.get('hook') == 'Stop']
            detects = [e for e in evs if e['ev'] == 'detect']
            last_detect = max([e['t'] for e in detects], default=0)
            if stops and stops[-1]['t'] > last_detect and now() - stops[-1]['t'] > 8: break
        mark('measure-end', id=eid)
        time.sleep(3)
    if scenario.startswith('close'):
        pass
    print('--- screen tail ---'); print(s.screen(2500)[-2500:])
    end_session(s, scenario)

def watchers():
    out = subprocess.run(['pgrep', '-fl', 'watch.mjs'], capture_output=True, text=True).stdout.strip()
    return out

def end_session(s, how):
    t = now()
    mark('close', how=how, watchers_before=watchers())
    if how == 'close-term': os.killpg(s.proc.pid, signal.SIGTERM) if False else s.proc.send_signal(signal.SIGTERM)
    elif how == 'close-kill': s.proc.send_signal(signal.SIGKILL)
    else: s.close_exit()
    try: s.proc.wait(timeout=20)
    except subprocess.TimeoutExpired: print('claude did not exit in 20s'); s.proc.kill()
    time.sleep(3)
    mark('closed', how=how, claude_exit=s.proc.returncode, watchers_after=watchers())
    print('closed via', how, 'exit', s.proc.returncode, '| watchers after 3s:', watchers() or 'none')

if __name__ == '__main__':
    scenario = sys.argv[1]
    repeats = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    if scenario.startswith('close'):
        mark('scenario', name=scenario)
        s, _ = start(); prompt_and_wait(s, 'Reply with exactly: ready'); time.sleep(3)
        print('watchers alive before close:', watchers() or 'none')
        end_session(s, scenario)
    elif scenario == 'probe':
        mark('scenario', name='probe')
        s, _ = start(); time.sleep(5); print(s.screen(4000)); end_session(s, 'close-exit')
    else:
        run(scenario, repeats)
