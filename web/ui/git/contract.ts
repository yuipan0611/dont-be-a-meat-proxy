// Adapts the Hub Git board API (GitBoardPage) to what the cat-arm layout draws.
import type { GitBoardPage, GitSnapshot } from '../types.ts';

export interface TeamRoute {
  teamId: string | null;
  boardId: string;
}

/** /teams/:teamId[/boards/:boardId] or ?board=:boardId. GUESS: the default board id is "main". */
export function parseTeamRoute(pathname: string, search: string): TeamRoute {
  const m = /^\/teams\/([^/]+)(?:\/boards\/([^/]+))?\/?$/.exec(pathname);
  const q = new URLSearchParams(search).get('board');
  const clean = (v: string | null | undefined) => (v && /^[\w.-]{1,80}$/.test(v) ? v : null);
  return { teamId: clean(m?.[1] ? decodeURIComponent(m[1]) : null), boardId: clean(q) ?? clean(m?.[2] ? decodeURIComponent(m[2]) : null) ?? 'main' };
}

/**
 * Personal boards use /api/git-boards/:boardId/git. The team version only adds a prefix.
 * GUESS until the Hub route is fixed: the prefix is /api/teams/:teamId.
 */
export const TEAM_PREFIX = (teamId: string) => `/api/teams/${encodeURIComponent(teamId)}`;

export function gitBoardUrl(route: TeamRoute, offset = 0): string {
  const base = `${route.teamId ? TEAM_PREFIX(route.teamId) : '/api'}/git-boards/${encodeURIComponent(route.boardId)}/git`;
  return offset > 0 ? `${base}?offset=${offset}` : base;
}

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
