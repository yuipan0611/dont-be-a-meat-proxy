import { StrictMode, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronLeft, Ellipsis, Inbox, UsersRound, X } from 'lucide-react';
import { Board } from './board/Board.tsx';
import { canKeepTrialThroughLogin, clearTrial, trialToSave } from './board/trial.ts';
import './styles.css';
import './team-board.css';

function TrialBoard({ save }: { save: boolean }) {
  const route = useMemo(() => ({ teamId: null, boardId: 'trial', localTrial: true }), []);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);

  async function saveBoard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const name = new FormData(event.currentTarget).get('name');
    setPending(true);
    setNotice('');
    try {
      const response = await fetch('/try', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, ...trialToSave() }),
      });
      const result = await response.json();
      if (response.status === 401) { location.assign('/try?save=1'); return; }
      if (!response.ok) { setNotice(result.error || 'We couldn’t save the board.'); return; }
      clearTrial();
      location.assign(result.href);
    } catch {
      setNotice('We couldn’t save the board. Your trial edits are still in this tab.');
    } finally { setPending(false); }
  }

  return (
    <div className="shell team-canvas-shell">
      <header className="board-bar">
        <a className="board-brand" href="/welcome" aria-label="Nekonode home">
          <img width="36" height="36" src="/brand/nekonode-avatar.png" alt="" /><span>Nekonode</span>
        </a>
        <h1>Trial board</h1>
        {!save && <a className="members trial-sign-in" href="/try?save=1" onClick={event => {
          if (canKeepTrialThroughLogin()) return;
          event.preventDefault();
          setNotice('Allow browser storage to keep your edits when you sign in.');
        }}>Sign in to save</a>}
      </header>
      {save && <section className="trial-save" aria-label="Save your trial board">
        <form onSubmit={saveBoard}>
          <label>Team name <input name="name" required maxLength={80} placeholder="e.g. Studio Team" disabled={pending} /></label>
          <button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Create team and save'}</button>
          <a href="/try">Keep trying the board</a>
        </form>
        <p>After saving, you can invite teammates from your board.</p>
      </section>}
      {notice && <p className="trial-notice" role="alert">{notice}</p>}
      <main className="main" inert={pending}><div className="workspace"><Board route={route} bg="paper" /></div></main>
    </div>
  );
}

function TeamBoardPage({ teamId, name, owner, inbox }: { teamId: string; name: string; owner: boolean; inbox: boolean }) {
  const route = useMemo(() => ({ teamId, boardId: 'main' }), [teamId]);
  const [bg, setBg] = useState<'paper' | 'white'>('paper');
  const [membersOpen, setMembersOpen] = useState(false);
  const membersDialog = useRef<HTMLDialogElement>(null);
  const membersButton = useRef<HTMLButtonElement>(null);
  const teamUrl = `/teams/${encodeURIComponent(teamId)}`;
  return (
    <div className="shell team-canvas-shell">
      <header className="board-bar">
        <a className="board-brand" href="/teams?view=all" aria-label="Nekonode · 小組首頁">
          <img width="36" height="36" src="/brand/nekonode-avatar.png" alt="" /><span>Nekonode</span>
        </a>
        <span className="crumb-sep" aria-hidden="true">/</span>
        <a className="board-back" href="/teams?view=all" aria-label="我的小組"><ChevronLeft size={17} aria-hidden="true" /><span>我的小組</span></a>
        <h1 title={name}>{name}</h1>
        {inbox && <a href={teamUrl + '/inbox'} aria-label="聊天收件匣" title="聊天收件匣"><Inbox size={18} /><span>聊天收件匣</span></a>}
        <button type="button" ref={membersButton} className="members" aria-label="成員與邀請" aria-haspopup="dialog" title="成員與邀請"
          onClick={() => { setMembersOpen(true); membersDialog.current?.showModal(); }}><UsersRound size={17} aria-hidden="true" /><span>成員與邀請</span></button>
        <button popoverTarget="board-options" aria-label="白板選項" title="白板選項"><Ellipsis size={20} /></button>
        <nav id="board-options" popover="auto" aria-label="白板選項">
          <a className="btn btn-sm" href={teamUrl + '/board?layout=classic'}>舊版白板</a>
          <a href={teamUrl}>小組設定</a>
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
      <dialog ref={membersDialog} className="team-members-drawer" aria-labelledby="members-drawer-title"
        onClose={() => { setMembersOpen(false); membersButton.current?.focus(); }}>
        <header><h2 id="members-drawer-title">成員與邀請</h2>
          <form method="dialog"><button type="submit" aria-label="關閉成員與邀請"><X size={21} aria-hidden="true" /></button></form>
        </header>
        {membersOpen && <iframe title="小組成員與邀請" src={teamUrl + '?view=members&embed=1'} onLoad={({ currentTarget }) => {
          currentTarget.contentDocument?.addEventListener('keydown', event => {
            if (event.key === 'Escape') membersDialog.current?.close();
          });
        }} />}
      </dialog>
    </div>
  );
}

// The authenticated Hub page provides this metadata. All operations still go through the Hub ACL.
const root = document.getElementById('pawprint-team-board');
if (root?.dataset.trial) {
  createRoot(root).render(<StrictMode><TrialBoard save={root.dataset.trial === 'save'} /></StrictMode>);
} else if (root?.dataset.team && root.dataset.name) {
  createRoot(root).render(
    <StrictMode>
      <TeamBoardPage teamId={root.dataset.team} name={root.dataset.name} owner={root.dataset.role === 'owner'} inbox={root.dataset.inbox === '1'} />
    </StrictMode>,
  );
}
