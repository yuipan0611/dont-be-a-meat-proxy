// Preview build: the same Web App, with every /api call answered in the browser from demo data.
// Published as an artifact so Yui can click through without running the Hub. Nothing here talks to
// a server. Views map to plain #names because an artifact page cannot change its own path.
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { LoginPage } from './LoginPage.tsx';
import { setNav } from './nav.ts';
import sampleGit from '../preview/sample-git.json';
import { demoSnapshot } from '../src/demo-data.mjs';
import { createMemoryStore, createTeamsApi, seedDemoTeams } from '../src/teams.mjs';
import './styles.css';
import './preview.css';

const ORIGIN = 'https://hub.example';
const ME = { id: '00000000-0000-4000-8000-000000000000', name: '示範使用者', isAdmin: false };
const teamStore = createMemoryStore();
const ready = seedDemoTeams(teamStore, ME);
const teams = createTeamsApi({ store: teamStore, origin: ORIGIN });
const realFetch = window.fetch.bind(window);
let architecture: unknown = null;
const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, ORIGIN);
  const method = (init?.method ?? 'GET').toUpperCase();
  const path = url.pathname;
  if (path === '/api/me') return json(200, { id: ME.id, name: ME.name, demo: true, admin: false, providers: ['google'], loginProviders: ['google', 'discord'] });
  if (path === '/api/overview') return json(200, demoSnapshot({ repo: 'example/welfare-nav' }));
  if (path === '/api/architecture') {
    architecture ??= await realFetch('architecture.json').then((r) => r.json(), () => ({ nodes: [], edges: [] }));
    return json(200, architecture);
  }
  if (/^\/api(?:\/teams\/[\w.-]+)?\/git-boards\/[\w.-]+\/git$/.test(path)) {
    const offset = Number(url.searchParams.get('offset') ?? 0) || 0;
    const commits = sampleGit.commits.slice(offset, offset + 100);
    return json(200, { ...sampleGit, commits, nextOffset: offset + 100 < sampleGit.commits.length ? offset + 100 : null, total: sampleGit.commits.length });
  }
  if (/^\/api\/(teams|invites)(\/|$)/.test(path)) {
    await ready;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : { all: url.searchParams.get('all') === '1' };
    const [status, value] = (await teams(method, path, body, ME)) as [number, unknown];
    return json(status, value);
  }
  if (path === '/auth/logout') return json(200, { ok: true });
  return json(404, { error: '預覽版沒有這個資料' });
};

// Views <-> app paths. Extra detail (which team, the ?new flag) stays in memory.
type View = 'board' | 'teams' | 'invite' | 'join' | 'login';
const VIEWS: Array<[View, string]> = [['board', '團隊白板'], ['teams', '你的小組'], ['invite', '邀請組員'], ['join', '加入小組'], ['login', '登入頁']];
const state = { teamId: 'team-demo01', code: 'PAWS-7K2Q', search: '' };
const viewOf = (h: string): View => (VIEWS.some(([v]) => `#${v}` === h) ? (h.slice(1) as View) : 'board');
function pathOf(view: View) {
  if (view === 'teams') return '/teams';
  if (view === 'invite') return `/teams/${state.teamId}/invite`;
  if (view === 'join') return `/join/${state.code}`;
  return `/teams/${state.teamId}`;
}
function open(href: string) {
  const u = new URL(href, ORIGIN);
  state.search = u.search;
  let m: RegExpExecArray | null;
  let view: View = 'board';
  if (/^\/teams\/?$/.test(u.pathname)) view = 'teams';
  else if ((m = /^\/teams\/([^/]+)\/invite\/?$/.exec(u.pathname))) { state.teamId = m[1]; view = 'invite'; }
  else if ((m = /^\/join\/([^/]+)\/?$/.exec(u.pathname))) { state.code = m[1]; view = 'join'; }
  else if ((m = /^\/teams\/([^/]+)/.exec(u.pathname))) state.teamId = m[1];
  if (location.hash === `#${view}`) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = view;
}
setNav({ here: () => ({ pathname: pathOf(viewOf(location.hash)), search: state.search }), go: (href) => open(href) });

// Links inside the app point at site paths; keep them inside the preview.
document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a[href^="/"]') as HTMLAnchorElement | null;
  if (!a || a.hasAttribute('download')) return;
  e.preventDefault();
  open(a.getAttribute('href')!);
}, true);

function Preview() {
  const [view, setView] = useState<View>(() => viewOf(location.hash));
  const [n, setN] = useState(0);
  useEffect(() => {
    const on = () => { setView(viewOf(location.hash)); setN((x) => x + 1); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return (
    <div className="pv-root">
      <nav className="pv-bar" aria-label="預覽畫面">
        <strong>Hub Web App 預覽</strong>
        <span className="pv-note">資料全是假的，存在你的瀏覽器裡；重新整理會重置小組和邀請。</span>
        <span className="pv-tabs">
          {VIEWS.map(([v, label]) => (
            <a key={v} href={`#${v}`} aria-current={v === view ? 'page' : undefined}
              onClick={(e) => { e.preventDefault(); state.search = ''; if (v === 'board' || v === 'invite') state.teamId = 'team-demo01'; if (v === 'join') state.code = 'PAWS-7K2Q'; if (v === 'login') location.hash = 'login'; else open(pathOf(v)); }}>{label}</a>
          ))}
        </span>
      </nav>
      <div className="pv-app">{view === 'login' ? <LoginPage cancelled={false} /> : <App key={`${view}-${n}`} />}</div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Preview /></StrictMode>);
