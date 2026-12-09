// Adapts the Hub Git board API (GitBoardPage) to what the cat-arm layout draws.
import type { GitBoardPage, GitBranch, GitRef, GitSnapshot } from '../types.ts';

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

/**
 * Reads one ref name. Full names (refs/heads/x, refs/remotes/origin/x, refs/tags/x, HEAD) are exact.
 * GUESS: a short name starting with "origin/" is the origin remote-tracking branch; any other short name is local.
 */
export function parseRef(name: string, sha: string): GitRef | null {
  if (name === 'HEAD') return { kind: 'head', name: 'HEAD', sha };
  let m = /^refs\/heads\/(.+)$/.exec(name);
  if (m) return { kind: 'local', name: m[1], sha };
  m = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(name) ?? /^(origin)\/(.+)$/.exec(name);
  if (m) return { kind: 'remote', remote: m[1], name: m[2], sha };
  m = /^refs\/tags\/(.+)$/.exec(name);
  if (m) return { kind: 'tag', name: m[1], sha };
  if (name.startsWith('refs/')) return null;
  return { kind: 'local', name, sha };
}

/**
 * One lane per branch tip. A remote-tracking branch shares its local branch's lane when both point at the
 * same commit; when they differ it keeps its own lane ("origin/main") so the divergence is drawn.
 */
export function branchesOf(refs: GitRef[]): GitBranch[] {
  const out = new Map<string, GitBranch>();
  const usable = refs.filter((r) => (r.kind === 'local' || r.kind === 'remote') && r.name !== 'HEAD');
  for (const r of usable) if (r.kind === 'local') out.set(r.name, { name: r.name, tip: r.sha });
  for (const r of usable) {
    if (r.kind !== 'remote') continue;
    const local = out.get(r.name);
    if (!local) out.set(r.name, { name: r.name, tip: r.sha });
    else if (local.tip !== r.sha) out.set(`${r.remote}/${r.name}`, { name: `${r.remote}/${r.name}`, tip: r.sha });
  }
  return [...out.values()];
}

export interface Badge {
  kind: 'branch' | 'tag' | 'head';
  name: string;
  /** The local branch points here. */
  local: boolean;
  /** Remotes whose tracking branch of the same name points here ("origin"). */
  remotes: string[];
}

/** Ref badges per commit, merged the way Git Graph does: "frontend | origin" when local and remote agree. */
export function badgesByCommit(refs: GitRef[]): Map<string, Badge[]> {
  const out = new Map<string, Badge[]>();
  const at = (sha: string) => { let l = out.get(sha); if (!l) out.set(sha, (l = [])); return l; };
  for (const r of refs) {
    if (r.kind === 'head') continue;
    const list = at(r.sha);
    if (r.kind === 'tag') { list.push({ kind: 'tag', name: r.name, local: false, remotes: [] }); continue; }
    const kind = r.name === 'HEAD' ? 'head' : 'branch';
    const same = list.find((b) => b.kind === kind && b.name === r.name);
    const b = same ?? { kind, name: r.name, local: false, remotes: [] };
    if (!same) list.push(b);
    if (r.kind === 'local') b.local = true; else b.remotes.push(r.remote!);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.local) - Number(a.local) || (a.kind === 'tag' ? 1 : 0) - (b.kind === 'tag' ? 1 : 0));
  return out;
}

export interface GitView {
  /** null = every branch. */
  branch: string | null;
  remotes: boolean;
}

/** Git Graph's "Branches" filter and "Show Remote Branches" toggle: keep only what the chosen refs can reach. */
export function viewSnapshot(snap: GitSnapshot, view: GitView): GitSnapshot {
  const all = snap.refs ?? snap.branches.map((b): GitRef => ({ kind: 'local', name: b.name, sha: b.tip }));
  const refs = all.filter((r) => (view.remotes || r.kind !== 'remote') && (view.branch === null || r.kind === 'head' || ((r.kind === 'local' || r.kind === 'remote') && r.name === view.branch)));
  if (view.branch === null && view.remotes) return { ...snap, refs, branches: branchesOf(refs) };
  const byHash = new Map(snap.commits.map((c) => [c.hash, c]));
  const reach = new Set<string>();
  const stack = refs.filter((r) => r.kind !== 'head' && r.name !== 'HEAD').map((r) => r.sha);
  while (stack.length) {
    const h = stack.pop()!;
    if (reach.has(h)) continue;
    reach.add(h);
    for (const p of byHash.get(h)?.parents ?? []) if (byHash.has(p)) stack.push(p);
  }
  const kept = refs.filter((r) => reach.has(r.sha));
  return { ...snap, commits: snap.commits.filter((c) => reach.has(c.hash)), refs: kept, branches: branchesOf(kept) };
}

export function toGitSnapshot(page: GitBoardPage, previous?: GitSnapshot): GitSnapshot {
  const seen = new Set(previous?.commits.map((c) => c.hash));
  const commits = [
    ...(previous?.commits ?? []),
    ...page.commits.filter((c) => !seen.has(c.sha)).map((c) => ({ hash: c.sha, parents: c.parents ?? [], subject: c.subject, author: c.author, date: c.authoredAt, url: c.url ?? null })),
  ];
  const refs = [
    ...page.refs.map((r) => parseRef(r.name, r.sha)),
    ...(page.tags ?? []).map((t): GitRef => ({ kind: 'tag', name: t.name.replace(/^refs\/tags\//, ''), sha: t.sha })),
  ].filter((r): r is GitRef => r !== null)
    .filter((r, i, all) => all.findIndex((o) => o.kind === r.kind && o.name === r.name && o.remote === r.remote) === i);
  const branches = branchesOf(refs);
  const names = branches.map((b) => b.name);
  return {
    available: true,
    repo: remoteLabel(page.remote) ?? previous?.repo,
    defaultBranch: page.defaultBranch && names.includes(page.defaultBranch) ? page.defaultBranch : names.includes('main') ? 'main' : names.includes('master') ? 'master' : previous?.defaultBranch,
    branches,
    commits,
    refs,
    head: refs.find((r) => r.kind === 'head')?.sha,
    nextOffset: page.nextOffset,
    total: page.total,
  };
}
