// Adapts the Hub Git board API (GitBoardPage) to what the cat-arm layout draws.
import type { GitBoardPage, GitBranch, GitRef, GitSnapshot } from '../types.ts';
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

/** One lane per branch name; the local tip wins over the remote-tracking one. */
export function branchesOf(refs: GitRef[]): GitBranch[] {
  const out = new Map<string, GitBranch>();
  for (const r of refs) {
    if ((r.kind !== 'local' && r.kind !== 'remote') || r.name === 'HEAD') continue;
    if (r.kind === 'local' || !out.has(r.name)) out.set(r.name, { name: r.name, tip: r.sha });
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
  if (!view.branch && snap.head) stack.push(snap.head);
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
  // The tags collection contains the peeled commit ID for annotated tags.
  const candidates = [
    ...(page.tags ?? []).map((t): GitRef => ({ kind: 'tag', name: t.name.replace(/^refs\/tags\//, ''), sha: t.sha })),
    ...page.refs.map((r) => parseRef(r.name, r.sha)),
  ];
  const unique = new Map<string, GitRef>();
  for (const ref of candidates) {
    if (!ref) continue;
    const key = JSON.stringify([ref.kind, ref.name, ref.remote]);
    if (!unique.has(key)) unique.set(key, ref);
  }
  const refs = [...unique.values()];
  const branches = branchesOf(refs);
  const names = branches.map((b) => b.name);
  return {
    available: true,
    repo: remoteLabel(page.remote) ?? previous?.repo,
    defaultBranch: names.includes('main') ? 'main' : names.includes('master') ? 'master' : undefined,
    branches,
    commits,
    refs,
    head: page.head ?? refs.find((r) => r.kind === 'head')?.sha,
    nextOffset: page.nextOffset,
    total: page.total,
  };
}
