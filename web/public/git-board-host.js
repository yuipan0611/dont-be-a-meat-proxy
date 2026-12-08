const root = document.getElementById('git-board-root');
const team = root.dataset.team;
const boardId = team ? 'main' : location.pathname.split('/').pop();
try {
  const { mountBoard } = await import('/git-board-assets/board.js');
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
