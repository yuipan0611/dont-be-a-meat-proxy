import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Ellipsis, Inbox, UsersRound } from 'lucide-react';
import { Board } from './board/Board.tsx';
import './styles.css';
import './team-board.css';

function TeamBoardPage({ teamId, name, owner, inbox }: { teamId: string; name: string; owner: boolean; inbox: boolean }) {
  const route = useMemo(() => ({ teamId, boardId: 'main' }), [teamId]);
  const [bg, setBg] = useState<'paper' | 'white'>('paper');
  const teamUrl = `/teams/${encodeURIComponent(teamId)}`;
  return (
    <div className="shell team-canvas-shell">
      <header className="board-bar">
        <a className="board-brand" href="/teams?view=all" aria-label="Pawprint Board · 我的小組">
          <img width="42" height="42" src="/brand/pawprint-cat.svg" alt="" /><span>Pawprint Board</span>
        </a>
        <span className="crumb-sep" aria-hidden="true">/</span>
        <h1 title={name}>{name}</h1>
        {inbox && <a href={teamUrl + '/inbox'} aria-label="聊天收件匣" title="聊天收件匣"><Inbox size={18} /><span>聊天收件匣</span></a>}
        <a className="members" href={teamUrl} aria-label="成員與邀請" title="成員與邀請"><UsersRound size={17} /><span>成員與邀請</span></a>
        <button popoverTarget="board-options" aria-label="白板選項" title="白板選項"><Ellipsis size={20} /></button>
        <nav id="board-options" popover="auto" aria-label="白板選項">
          <a href="/teams?view=all">我的小組</a>
          <a className="btn btn-sm" href={teamUrl + '/board?layout=classic'}>舊版白板</a>
          <div className="segmented" role="group" aria-label="白板底色">
            <button aria-pressed={bg === 'paper'} onClick={() => setBg('paper')}>紙色</button>
            <button aria-pressed={bg === 'white'} onClick={() => setBg('white')}>白色</button>
          </div>
          <form action="/teams/logout" method="post"><button type="submit">登出</button></form>
        </nav>
      </header>
      <main className="main">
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
