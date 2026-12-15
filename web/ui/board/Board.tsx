import type { WorkItem } from '../types.ts';
import { BoardView } from './BoardView.tsx';
import type { BoardRoute, HubError } from './hub.ts';
import { useHubBoard } from './useHubBoard.ts';

type Background = 'white' | 'paper';

function BoardProblem({ error, route }: { error: HubError; route: BoardRoute }) {
  if (route.localTrial) return <div className="board-problem" role="alert">
    <strong>We couldn’t open the trial board.</strong>
    <button className="btn" onClick={() => location.reload()}>Try again</button>
  </div>;
  const team = route.teamId;
  const action = error.kind === 'unauthorized'
    ? <a className="btn btn-primary" href={team ? `/teams/${encodeURIComponent(team)}/board` : '/auth/login'}>重新登入</a>
    : error.kind === 'forbidden' || error.kind === 'not-found'
      ? <a className="btn" href={team ? '/teams?view=all' : '/'}>{team ? '回到我的小組' : '回首頁'}</a>
      : <button className="btn" onClick={() => location.reload()}>重試</button>;
  return (
    <div className="board-problem" role="alert" data-error={error.kind}>
      <strong>{error.message}</strong>
      <span className="muted">{error.status ? `Hub 回應 ${error.status}` : '沒有收到 Hub 的回應'}。</span>
      {action}
    </div>
  );
}

export function Board({ route, asks = null, bg, onOpenItem, allowGitImport = false }: {
  route: BoardRoute;
  asks?: WorkItem[] | null;
  bg: Background;
  onOpenItem?: (id: string) => void;
  allowGitImport?: boolean;
}) {
  const board = useHubBoard(route);
  if (board.phase.kind === 'error') return <BoardProblem error={board.phase.error} route={route} />;
  if (board.phase.kind === 'loading' || !board.snapshot) return <div className="board-problem" role="status"><span className="muted">{route.localTrial ? 'Loading the board…' : '正在讀取白板…'}</span></div>;
  return <BoardView key={board.snapshot.viewerId} board={board} asks={asks} bg={bg} onOpenItem={onOpenItem} allowGitImport={allowGitImport} />;
}
