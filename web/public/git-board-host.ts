const root = document.getElementById('git-board-root');
const team = root.dataset.team;
const boardId = team ? 'main' : location.pathname.split('/').pop();
try {
  // The web server serves the Git board bundle built from web/git-board/src/board.ts at this URL.
  // @ts-expect-error -- TypeScript cannot resolve a URL path; the cast gives the bundle's real type.
  const { mountBoard } = await import('/git-board-assets/board.js') as typeof import('../git-board/src/board.ts');
  const me = team ? null : await fetch('/api/me', { signal: AbortSignal.timeout?.(2500) })
    .then((response) => response.ok ? response.json() : null)
    .catch(() => null);
  await mountBoard(root, {
    boardId, viewScope: root.dataset.viewScope || me?.draftOwner,
    apiRoot: team ? `/api/teams/${team}/git-boards` : undefined,
    allowGitImport: root.dataset.role === 'owner',
    allowLocalGitSync: !team,
  });
} catch {
  root.setAttribute('role', 'alert');
  root.textContent = '白板暫時無法開啟，請重新整理後再試。';
}
