import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, UnauthorizedError } from './api.ts';
import type { Architecture, GitSnapshot, Me, Overview } from './types.ts';
import { Logo } from './Logo.tsx';
import { LoginPage } from './LoginPage.tsx';
import { BoardView, boardStorageKey } from './board/BoardView.tsx';
import { needsDecision } from './board/model.ts';
import { parseTeamRoute, toGitSnapshot } from './git/contract.ts';
import { ActivityView } from './ActivityView.tsx';
import { ArchitectureView } from './ArchitectureView.tsx';
import { appRoute, PENDING_INVITE } from './teams/routes.ts';
import { go, here } from './nav.ts';
import { InvitePage, JoinPage, TeamsPage } from './teams/TeamPages.tsx';

type Page = 'board' | 'activity' | 'architecture';
type Status = { kind: 'loading' } | { kind: 'login'; error?: string } | { kind: 'ready'; me: Me } | { kind: 'failed'; message: string };

const PAGES: Array<[Page, string]> = [['board', '團隊看板'], ['activity', '交接與紀錄'], ['architecture', '系統架構']];

export function App() {
  const route = useMemo(() => parseTeamRoute(here().pathname, here().search), []);
  const where = useMemo(() => appRoute(here().pathname), []);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [overview, setOverview] = useState<Overview | null>(null);
  const [git, setGit] = useState<GitSnapshot | null>(null);
  const [map, setMap] = useState<Architecture | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState<Page>('board');
  const [openId, setOpenId] = useState<string | null>(null);
  const [bg, setBg] = useState<'white' | 'paper'>(() => (localStorage.getItem('hub-board:bg') === 'white' ? 'white' : 'paper'));

  const handle = useCallback((e: unknown) => {
    if (e instanceof UnauthorizedError) setStatus({ kind: 'login', error: '登入已過期或資格已變更，請重新登入。' });
    else setLoadError(e instanceof Error ? e.message : '目前無法讀取資料。');
  }, []);

  const refresh = useCallback(async () => {
    try { setOverview(await api.overview()); setLoadError(null); } catch (e) { handle(e); }
  }, [handle]);

  const needLogin = useCallback(() => setStatus({ kind: 'login', error: '登入已過期或資格已變更，請重新登入。' }), []);

  useEffect(() => {
    api.me().then(
      (me) => {
        // Came back from login with an invite in hand: finish joining first.
        const pending = sessionStorage.getItem(PENDING_INVITE);
        if (pending && where.kind !== 'join') { go(`/join/${encodeURIComponent(pending)}`, true); return; }
        setStatus({ kind: 'ready', me });
        if (where.kind !== 'board') return;
        void refresh();
        api.gitBoard(route).then((page) => setGit(toGitSnapshot(page)), (e) => { setGit({ available: false, message: e instanceof ApiError ? e.message : '提交紀錄暫時讀不到。', branches: [], commits: [] }); if (e instanceof UnauthorizedError) handle(e); });
      },
      (e) => setStatus(e instanceof UnauthorizedError ? { kind: 'login' } : { kind: 'failed', message: e instanceof Error ? e.message : '無法連線' }),
    );
  }, [refresh, handle, route, where]);

  useEffect(() => {
    if (status.kind !== 'ready' || where.kind !== 'board') return;
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, 30_000);
    return () => clearInterval(t);
  }, [status.kind, refresh, where.kind]);

  useEffect(() => {
    if (page === 'architecture' && !map && status.kind === 'ready') api.architecture().then(setMap, handle);
  }, [page, map, status.kind, handle]);

  useEffect(() => { localStorage.setItem('hub-board:bg', bg); }, [bg]);

  const items = overview?.items ?? [];
  const asks = useMemo(() => needsDecision(items), [items]);
  const drafts = overview?.decisions?.length ?? 0;

  if (status.kind === 'loading') return <div className="canvas-empty">載入中…</div>;
  if (status.kind === 'failed') return <div className="canvas-empty"><strong>暫時連不上 Hub</strong>{status.message}</div>;
  if (status.kind === 'login') return <LoginPage cancelled={new URLSearchParams(here().search).get('login') === 'cancelled'} error={status.error} inviteCode={where.kind === 'join' ? where.code : undefined} />;
  if (where.kind === 'teams') return <TeamsPage me={status.me} onAuth={needLogin} />;
  if (where.kind === 'invite') return <InvitePage me={status.me} teamId={where.teamId} onAuth={needLogin} />;
  if (where.kind === 'join') return <JoinPage me={status.me} code={where.code} onAuth={needLogin} />;

  const key = boardStorageKey(status.me.id, route.teamId, route.boardId);
  const openItem = (id: string) => { setOpenId(id); setPage('activity'); };
  const sourceProblems = overview ? [overview.sources.mail, overview.sources.github, overview.sources.decisions].filter((s): s is NonNullable<typeof s> => !!s && !s.ok).map((s) => s.message) : [];
  const updated = overview?.fetchedAt ? new Date(overview.fetchedAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <div className="shell">
      <header className="topbar">
        <a href="/teams" className="brand-link" title="你的小組"><Logo size={24} title="Hub" /><strong style={{ color: 'var(--ink)' }}>Hub</strong></a>
        {route.teamId && <><span className="crumb-sep">/</span><span className="crumb">{route.teamId}</span></>}
        <span className="crumb-sep">/</span>
        <span className="crumb">{PAGES.find(([p]) => p === page)?.[1]}</span>
        <span className="spacer" />
        <span className="account">{status.me.name}</span>
        {!status.me.demo && (
          <button className="btn btn-sm" onClick={async () => { await api.logout(); location.reload(); }}>登出</button>
        )}
      </header>
      <div className="body">
        <nav className="nav" aria-label="主要導覽">
          {PAGES.map(([p, label]) => (
            <button key={p} aria-current={page === p ? 'page' : undefined} onClick={() => setPage(p)}>
              {label}
              {p === 'activity' && asks.length + drafts > 0 && <span className="count" aria-label={`${asks.length + drafts} 件需要決定`}>{asks.length + drafts}</span>}
            </button>
          ))}
          <span className="grow" />
          <div className="status">
            <strong style={{ color: 'var(--ink)', fontWeight: 600 }}>yui貓</strong> 會在 Discord 通知你
            {updated && <><br />資料更新於 {updated}</>}
          </div>
        </nav>
        <main className="main" id="main">
          <div className="page-head">
            <h1>{PAGES.find(([p]) => p === page)?.[1]}</h1>
            {page === 'board' && <span className="muted" style={{ fontSize: 13 }}>{new Set(items.map((i) => i.author)).size} 個 agent · {items.length} 筆回報</span>}
            <span className="spacer" />
            {page === 'board' && (
              <div className="segmented" role="group" aria-label="白板底色">
                <button aria-pressed={bg === 'paper'} onClick={() => setBg('paper')}>紙色</button>
                <button aria-pressed={bg === 'white'} onClick={() => setBg('white')}>白色</button>
              </div>
            )}
            <button className="btn btn-sm" onClick={() => void refresh()}>重新整理</button>
          </div>
          {status.me.demo && <p className="notice banner">本機預覽：工作紀錄是合成範例，不代表正式部署狀態。</p>}
          {(loadError || sourceProblems.length > 0) && <p className="notice notice-error banner" role="alert">{loadError ?? sourceProblems.join('；')}</p>}
          {page === 'board' && (
            <div className="workspace">
              <BoardView key={key} storageKey={key} items={items} git={git} asks={asks} drafts={overview?.decisions ?? []} bg={bg} onOpenItem={openItem}
                onLoadMore={git?.nextOffset ? () => api.gitBoard(route, git.nextOffset!).then((page) => setGit((prev) => toGitSnapshot(page, prev ?? undefined)), handle) : undefined} />
            </div>
          )}
          {page === 'activity' && <ActivityView items={items} issues={overview?.issues ?? []} openId={openId} onOpen={setOpenId} />}
          {page === 'architecture' && <ArchitectureView map={map} />}
        </main>
      </div>
    </div>
  );
}
