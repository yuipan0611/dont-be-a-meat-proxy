import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Logo } from './Logo.tsx';
import { Board } from './board/Board.tsx';
import './styles.css';

function TeamBoardPage({ teamId, name, owner, inbox }: { teamId: string; name: string; owner: boolean; inbox: boolean }) {
  const route = useMemo(() => ({ teamId, boardId: 'main' }), [teamId]);
  const [bg, setBg] = useState<'paper' | 'white'>('paper');
  const teamUrl = `/teams/${encodeURIComponent(teamId)}`;
  return (
    <div className="shell team-canvas-shell">
      <header className="topbar">
        <Logo size={24} title="Pawprint" />
        <a className="crumb" href="/teams">我的小組</a>
        <span className="spacer" />
        {inbox ? <a className="btn btn-sm" href={teamUrl + '/inbox'}>聊天收件匣</a> : null}
        <a className="btn btn-sm" href={teamUrl}>成員與邀請</a>
      </header>
      <main className="main">
        <div className="page-head">
          <h1>{name}</h1>
          <span className="spacer" />
          <a className="btn btn-sm" href={teamUrl + '/board'}>標準白板</a>
          <div className="segmented" role="group" aria-label="白板底色">
            <button aria-pressed={bg === 'paper'} onClick={() => setBg('paper')}>紙色</button>
            <button aria-pressed={bg === 'white'} onClick={() => setBg('white')}>白色</button>
          </div>
        </div>
        <div className="workspace"><Board route={route} bg={bg} allowGitImport={owner} /></div>
      </main>
    </div>
  );
}

// The authenticated Hub page provides this metadata. All operations still go through the Hub ACL.
const root = document.getElementById('pawprint-team-board');
if (root?.dataset.team && root.dataset.name) {
  createRoot(root).render(
    <StrictMode>
      <TeamBoardPage teamId={root.dataset.team} name={root.dataset.name} owner={root.dataset.role === 'owner'} inbox={root.dataset.inbox === '1'} />
    </StrictMode>,
  );
}
