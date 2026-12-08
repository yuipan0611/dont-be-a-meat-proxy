// Adapts the Hub Git board API (GitBoardPage) to what the cat-arm layout draws.
import type { GitBoardPage, GitSnapshot } from '../types.ts';
import { boardBase, type BoardRoute } from '../board/hub.ts';

export type TeamRoute = BoardRoute;

/**
 * Board pages, matching the Hub's own paths:
 *   /teams/:teamId/board (also /teams/:teamId)  → team board, always "main" (the Hub serves no other team board)
 *   /git-boards/:boardId, or / with ?board=      → personal board, default "main"
 */
export function parseTeamRoute(pathname: string, search: string): TeamRoute {
  const clean = (v: string | null | undefined, re = /^[\w-]{1,64}$/) => (v && re.test(v) ? v : null);
  const decode = (v: string | undefined) => { try { return v === undefined ? undefined : decodeURIComponent(v); } catch { return undefined; } };
  const team = /^\/teams\/([^/]+)(?:\/board)?\/?$/.exec(pathname);
  if (team) {
    const teamId = clean(decode(team[1]), /^[0-9a-f-]{1,64}$/i);
    if (teamId) return { teamId, boardId: 'main' };
  }
  const personal = /^\/git-boards\/([^/]+)\/?$/.exec(pathname);
  return { teamId: null, boardId: clean(decode(personal?.[1])) ?? clean(new URLSearchParams(search).get('board')) ?? 'main' };
}

export const gitBoardUrl = (route: TeamRoute, offset = 0): string => {
  const base = `${boardBase(route)}/git`;
  return offset > 0 ? `${base}?offset=${offset}` : base;
};

export function remoteLabel(remote: unknown): string | undefined {
  if (typeof remote === 'string') return remote.replace(/^.*github\.com[/:]/, '').replace(/\.git$/, '');
  if (remote && typeof remote === 'object') {
    const r = remote as Record<string, unknown>;
    for (const k of ['name', 'url']) if (typeof r[k] === 'string') return remoteLabel(r[k]);
  }
  return undefined;
}

export function toGitSnapshot(page: GitBoardPage, previous?: GitSnapshot): GitSnapshot {
  const seen = new Set(previous?.commits.map((c) => c.hash));
  const commits = [
    ...(previous?.commits ?? []),
    ...page.commits.filter((c) => !seen.has(c.sha)).map((c) => ({ hash: c.sha, parents: c.parents ?? [], subject: c.subject, author: c.author, date: c.authoredAt, url: c.url ?? null })),
  ];
  const branches = page.refs.map((r) => ({ name: r.name.replace(/^refs\/(heads|remotes\/[^/]+)\//, ''), tip: r.sha }))
    .filter((b, i, all) => b.name !== 'HEAD' && all.findIndex((o) => o.name === b.name) === i);
  const names = branches.map((b) => b.name);
  return {
    available: true,
    repo: remoteLabel(page.remote) ?? previous?.repo,
    defaultBranch: names.includes('main') ? 'main' : names.includes('master') ? 'master' : undefined,
    branches,
    commits,
    nextOffset: page.nextOffset,
    total: page.total,
  };
}
