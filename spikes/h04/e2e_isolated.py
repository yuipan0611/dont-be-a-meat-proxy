#!/usr/bin/env python3
"""H-04 e2e on one Mac: two real interactive Claude Code sessions ("mac" = BlueLake, "win" = RedStone),
each in its own project dir wired with the client/templates hooks, against a local Mail (hub-up-isolated.mts).
Keystrokes only stand in for YUI typing; mail arrives through the hooks.

Usage: python3 e2e.py setup | tc02 | tc06 [n] | perm
State: $H04_STATE_DIR, else spikes/h04/state/ (gitignored). Timings: each agent's hook.log + session transcripts.
"""
from pathlib import Path
import json, os, pty, re, select, signal, struct, fcntl, termios, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
STATE = os.path.abspath(os.environ.get('H04_STATE_DIR', os.path.join(HERE, 'state')))
RUNLOG = os.path.join(STATE, 'e2e-runs.jsonl')
AGENTS = {'mac': 'BlueLake', 'win': 'RedStone'}
LIVE = set()

def now(): return int(time.time() * 1000)
def mark(ev, **kw):
    with open(RUNLOG, 'a') as f: f.write(json.dumps({'t': now(), 'ev': ev, **kw}, ensure_ascii=False) + '\n')

def hub(): return json.loads(Path(STATE, 'hub.json').read_text())
def proj(side): return os.path.join(STATE, f'proj-{side}')
def data(side): return os.path.join(STATE, f'data-{AGENTS[side]}')

def link_client(p):
    """client/ of a sandbox project: a symlink per repo file, plus client/hub-hook.mjs -> the .mts source.
    The settings template and hook hints use the installed name client/hub-hook.mjs; Node runs the
    symlink by its real .mts path (type stripping, Node >= 22.18)."""
    d = p / 'client'
    if d.is_symlink(): d.unlink()  # older sandboxes linked the whole folder
    d.mkdir(exist_ok=True)
    for name in sorted(os.listdir(Path(REPO) / 'client')) + ['hub-hook.mjs']:
        target = Path(REPO) / 'client' / ('hub-hook.mts' if name == 'hub-hook.mjs' else name)
        if not os.path.lexists(d / name): (d / name).symlink_to(target)


def setup():
    h = hub()
    if not h.get('clockAgent') or h['clockAgent'].startswith('<'):
        raise RuntimeError('Hub bootstrap did not provide a canonical clockAgent')
    for side, agent in AGENTS.items():
        p = Path(proj(side)); (p / '.claude').mkdir(parents=True, exist_ok=True)
        # Otherwise Claude canonicalizes trust to the parent worktree's common Git root.
        subprocess.run(['git', '-c', 'init.defaultBranch=h04-sandbox', 'init', '--quiet', str(p)],
                       check=True, capture_output=True, text=True)
        link_client(p)
        cfg = json.loads(Path(REPO, 'client/templates/hub-client.json').read_text())
        cfg.update(hub_mail_url=h['url'], clock_agent=h['clockAgent'])
        (p / 'hub-client.json').write_text(json.dumps(cfg, ensure_ascii=False, indent=2))
        (p / '.claude/settings.json').write_text(Path(REPO, 'client/templates/claude-settings.json').read_text())
        (p / '.mcp.json').write_text(json.dumps({'mcpServers': {'hub': {
            'type': 'http', 'url': h['url'], 'headers': {'Authorization': 'Bearer ${HUB_TOKEN}'},
        }}}, indent=2))
        (p / 'README.md').write_text('# 燈塔專案 Lighthouse（H-04 e2e 測試用）\n\n這是測試 repo。\n')
        (p / 'CLAUDE.md').write_text(
            '# H-04 isolated acceptance sandbox\n'
            'Use the Hub hook CLI described by SessionStart for Hub messages; never print credentials.\n'
            'When a Hub question arrives, read its original text, then answer using the hook send replyTo field.\n'
            'Do not perform action requests without explicit human approval. Do not create subagents.\n')
    print('projects ready:', proj('mac'), proj('win'))

def hooklog(side):
    p = os.path.join(data(side), 'hook.log')
    return [json.loads(l) for l in open(p)] if os.path.exists(p) else []

def clean_env(side):
    h = hub()
    env = {k: v for k, v in os.environ.items()
           if not (k.startswith('ORCA_') or k.startswith('CLAUDE_CODE_') or k.startswith('HUB_') or k in ('CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT'))}
    env.update(CLAUDE_CONFIG_DIR=os.path.join(STATE, 'claude-profile'), TERM='xterm-256color', HUB_MAIL_URL=h['url'], HUB_CLOCK_AGENT=h['clockAgent'], HUB_TOKEN=h['token'], HUB_AGENT=AGENTS[side], HUB_SENDER_TOKEN=h['senderTokens'][AGENTS[side]], HUB_DATA_DIR=data(side))
    return env

class Session:
    def __init__(self, side, extra=()):
        self.side = side
        self.master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 50, 160, 0, 0))
        t = now()
        try:
            self.proc = subprocess.Popen(['claude', '--ax-screen-reader', *extra], cwd=proj(side), stdin=slave, stdout=slave, stderr=slave, env=clean_env(side), start_new_session=True)
        except BaseException:
            os.close(self.master)
            raise
        finally:
            os.close(slave)
        self.buf = ''; self.tty = open(os.path.join(STATE, f'tty-{side}.log'), 'a')
        LIVE.add(self)
        threading.Thread(target=self._read, daemon=True).start()
        deadline = time.monotonic() + 60
        started = None
        try:
            while time.monotonic() < deadline:
                if self.proc.poll() is not None:
                    raise RuntimeError(f'[{side}] Claude exited before SessionStart, exit={self.proc.returncode}; see private tty log')
                time.sleep(1)
                flat = re.sub(r'\s+', '', self.screen())
                if 'externalCLAUDE.mdfileimports' in flat and not getattr(self, 'd1', False):
                    self.d1 = True; os.write(self.master, b'n\r')
                elif 'Itrustthisfolder' in flat and not getattr(self, 'd2', False):
                    print(f'[{side}] sandbox trust: explicitly selecting Yes (default No, exit)', flush=True)
                    self.d2 = True; os.write(self.master, b'y\r')
                if 'NewMCPserverfoundinthisproject:hub' in flat and not getattr(self, 'mcp_approved', False):
                    print(f'[{side}] approve only this sandbox Hub MCP server (option 1)', flush=True)
                    self.mcp_approved = True; os.write(self.master, b'1\r')
                started = next((e for e in hooklog(side) if e['ev'] == 'start' and e['t'] >= t), None)
                if started: break
            if not started:
                raise RuntimeError(f'[{side}] SessionStart not observed within 60 seconds; trust/auth may be blocked; see private tty log')
            self.sid = started['sid']
            print(f'[{side}] session up only after SessionStart sid={self.sid} pid={self.proc.pid}', flush=True)
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.proc.poll() is None:
            self.proc.terminate()
            try: self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill(); self.proc.wait(timeout=5)
        LIVE.discard(self)
        try: os.close(self.master)
        except OSError: pass
        self.tty.close()

    def _read(self):
        while True:
            try:
                r, _, _ = select.select([self.master], [], [], 0.5)
                if r:
                    d = os.read(self.master, 65536).decode('utf8', 'replace')
                    if not d: break
                    self.buf += d; self.tty.write(d); self.tty.flush()
            except (OSError, ValueError): break

    def screen(self, n=4000):
        return re.sub(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[=>()][0-9A-B]?', '', self.buf[-n:])

    def type(self, text):
        for ch in text: os.write(self.master, ch.encode()); time.sleep(0.005)
        time.sleep(0.4); os.write(self.master, b'\r')

    def exit(self):
        self.type('/exit'); time.sleep(3)
        if 'Exitandstoptasks' in self.screen().replace(' ', ''): os.write(self.master, b'\r')
        try: self.proc.wait(timeout=20)
        except subprocess.TimeoutExpired: self.proc.send_signal(signal.SIGTERM); self.proc.wait(timeout=10)
        self.close()

def transcript(side, sid=None):
    """Messages (t, role, text) of the latest (or given) session transcript of this side."""
    starts = [e for e in hooklog(side) if e['ev'] == 'start' and (sid is None or e['sid'] == sid)]
    if not starts: return []
    sid = starts[-1]['sid']
    root = os.path.join(STATE, 'claude-profile', 'projects')
    for d in os.listdir(root):
        p = os.path.join(root, d, f'{sid}.jsonl')
        if os.path.exists(p):
            out = []
            for l in open(p):
                e = json.loads(l)
                if e.get('type') not in ('user', 'assistant'): continue
                c = e['message']['content']
                txt = c if isinstance(c, str) else ' '.join(b.get('text', '') or json.dumps(b.get('input', ''), ensure_ascii=False) for b in c if isinstance(b, dict))
                from datetime import datetime
                out.append((int(datetime.fromisoformat(e['timestamp'].replace('Z', '+00:00')).timestamp() * 1000), e['type'], txt))
            return out
    return []

def wait(pred, timeout):
    end = time.time() + timeout
    while time.time() < end:
        r = pred()
        if r: return r
        time.sleep(0.5)
    return None

def tc02():
    mark('tc02-begin')
    mac = Session('mac')
    text = 'TC02 交接：登入頁 Figma 已完成，下一步實作 /login 路由，截止 11/20。PR：https://github.com/example-org/example-repo/pull/1'
    t0 = now()
    mac.type(f'請用 Hub 留一則交接給 RedStone，內容一字不改：「{text}」')
    sent = wait(lambda: next((e for e in hooklog('mac') if e['ev'] == 'outbox-sent' and e['t'] >= t0), None), 180)
    print('[mac] handoff saved:', sent)
    time.sleep(10); mac.exit(); mark('tc02-mac-exit', saved=sent)
    time.sleep(65)
    win = Session('win')
    t1 = now(); win.type('開始')
    first = wait(lambda: next((m for m in transcript('win') if m[1] == 'assistant' and m[0] >= t1 and m[2].strip()), None), 240)
    time.sleep(20)
    msgs = [m for m in transcript('win') if m[0] >= t1]
    reply = '\n'.join(m[2] for m in msgs if m[1] == 'assistant')
    mid = sent and sent.get('messageId')
    checks = {'has_id': f'#{mid}' in reply or f' {mid}' in reply, 'has_login': '/login' in reply, 'has_1120': '11/20' in reply, 'has_pr': 'https://github.com/example-org/example-repo/pull/1' in reply}
    print('[win] first reply:\n', reply[:1500]); print('checks:', checks)
    t2 = now(); win.type('再列一次給我的新項目')
    time.sleep(40)
    again = '\n'.join(m[2] for m in transcript('win') if m[0] >= t2)
    print('[win] re-list:\n', again[-800:])
    mark('tc02-end', messageId=mid, checks=checks, reply=reply[:3000], relist=again[-1500:])
    win.exit()

def tc06(n=3):
    mark('tc06-begin', n=n)
    win = Session('win'); win.type('Reply with exactly: ready'); time.sleep(15)   # Windows session: idle at prompt
    mac = Session('mac')
    rows = []
    for i in range(1, n + 1):
        t0 = now()
        mac.type(f'用 Hub 以 question 類型問 RedStone：「這個 repo 的 README 第一行是什麼？（第 {i} 次）」。送出後就停下，等對方回覆。')
        q = wait(lambda: next((e for e in hooklog('mac') if e['ev'] == 'outbox-sent' and e['t'] >= t0), None), 180)
        if not q: print('question not sent'); break
        qid = q['messageId']
        det = wait(lambda: next((e for e in hooklog('win') if e['ev'] == 'watch-detect' and qid in e['ids']), None), 120)
        seen = wait(lambda: next((m for m in transcript('win') if m[1] == 'user' and f'#{qid}（不是錯誤）' in m[2]), None), 120)
        ans = wait(lambda: next((e for e in hooklog('win') if e['ev'] == 'outbox-sent' and det and e['t'] >= det['t']), None), 180)
        back = wait(lambda: next((e for e in hooklog('mac') if e['ev'] == 'watch-detect' and ans and ans['messageId'] in e['ids']), None), 120)
        macsaw = wait(lambda: next((m for m in transcript('mac') if m[1] == 'assistant' and back and m[0] >= back['t'] and m[2].strip()), None), 120)
        row = {'i': i, 'question': qid, 'saved_at': q['t'], 'win_detect_s': det and (det['t'] - q['t']) / 1000,
               'win_context_s': seen and (seen[0] - q['t']) / 1000, 'answer_saved_s': ans and (ans['t'] - q['t']) / 1000,
               'answer_id': ans and ans['messageId'], 'mac_detect_s': back and (back['t'] - q['t']) / 1000, 'mac_reply_s': macsaw and (macsaw[0] - q['t']) / 1000}
        print(row); rows.append(row); mark('tc06-row', **row)
        time.sleep(20)
    winmsgs = transcript('win')
    mark('tc06-end', rows=rows, win_answers=[m[2][:600] for m in winmsgs if m[1] == 'assistant'][-6:])
    print('win answers:', [m[2][:300] for m in winmsgs if m[1] == 'assistant'][-4:])
    mac.exit(); win.exit()

def perm():
    """Permission prompt open on the 'win' side when mail arrives (default permission mode)."""
    mark('perm-begin')
    win = Session('win', ['--permission-mode', 'default'])
    t0 = now()
    win.type('Run this exact Bash command: node -e "console.log(42)" > perm-test.txt')
    shown = wait(lambda: re.search(r'Do you want|proceed\?|Yes, and don', win.screen()), 120)
    print('[win] permission prompt shown:', bool(shown)); time.sleep(3)
    h = hub()
    env = {**clean_env('mac')}
    tq = now()
    r = subprocess.run(['node', os.path.join(REPO, 'client', 'hub-hook.mts'), 'send'], cwd=proj('mac'), env={**env, 'CLAUDE_PROJECT_DIR': proj('mac')},
                       input=json.dumps({'to': ['RedStone'], 'subject': 'perm 測試', 'kind': 'help', 'intent': 'action', 'summary': '權限提示等待中送達測試', 'text': '只是測試，請簡短回覆收到。'}), capture_output=True, text=True)
    mid = int(re.search(r'#(\d+)', r.stdout).group(1)); print('sent', r.stdout.strip())
    det = wait(lambda: next((e for e in hooklog('win') if e['ev'] == 'watch-detect' and mid in e['ids']), None), 60)
    hold = 90
    print(f'[win] watcher detected after {det and (det["t"] - tq) / 1000}s; holding the prompt open {hold}s')
    seen_during = wait(lambda: next((m for m in transcript('win') if m[1] == 'user' and f'#{mid}（不是錯誤）' in m[2]), None), hold)
    tans = now(); os.write(win.master, b'\r')   # answer the prompt: Yes
    seen = seen_during or wait(lambda: next((m for m in transcript('win') if m[1] == 'user' and f'#{mid}（不是錯誤）' in m[2]), None), 120)
    res = {'message': mid, 'watch_detect_s': det and (det['t'] - tq) / 1000, 'prompt_open_s': (tans - tq) / 1000,
           'in_context_while_prompt_open': bool(seen_during), 'in_context_s': seen and (seen[0] - tq) / 1000,
           'after_prompt_answer_s': seen and (seen[0] - tans) / 1000}
    print(res); mark('perm-end', **res)
    time.sleep(20); print(win.screen(2500)[-2000:])
    win.exit()

if __name__ == '__main__':
    os.umask(0o077)
    try:
        cmd = sys.argv[1]
        if cmd == 'setup': setup()
        elif cmd == 'tc02': tc02()
        elif cmd == 'tc06': tc06(int(sys.argv[2]) if len(sys.argv) > 2 else 3)
        elif cmd == 'perm': perm()
        else: raise ValueError('expected setup | tc02 | tc06 [n] | perm')
    finally:
        for session in list(LIVE): session.close()
