// Lays a Git history out as cat-paw arms: each branch owns the commits on its first-parent path
// that no earlier branch claimed. The paw sits on the branch tip, the arm runs down to its oldest
// own commit, and a thin link joins it to the commit it forked from.
import type { GitBranch, GitCommit } from '../types.ts';

export interface Coat {
  name: string;
  fur: string;
  stripe: string | null;
  pad: string;
}

// Same six coats as the pawprint-board palette (docs/design/pawprint-board/git-graph-cat-paw-palette.md).
export const COATS: Coat[] = [
  { name: '橘虎斑', fur: '#E7BD84', stripe: '#BC8559', pad: '#D59692' },
  { name: '黑貓', fur: '#54515A', stripe: null, pad: '#A38E95' },
  { name: '灰虎斑', fur: '#B8B3AC', stripe: '#837E7B', pad: '#BC8F91' },
  { name: '三花', fur: '#EFE4D1', stripe: '#C68E62', pad: '#D59B98' },
  { name: '黑白賓士', fur: '#58545A', stripe: '#EDE5D9', pad: '#C5979D' },
  { name: '白貓', fur: '#F3ECE0', stripe: null, pad: '#D8AAA9' },
];

export interface LaidCommit extends GitCommit {
  row: number;
  lane: number;
  branch: string | null;
  refs: string[];
}

export interface Arm {
  branch: string;
  lane: number;
  coat: Coat;
  tipRow: number;
  endRow: number;
  /** Runs to the bottom of the list because history continues past the loaded commits. */
  open: boolean;
  join: { lane: number; row: number } | null;
  /** False for history that only a merge brought in: it has no branch name, so it gets no paw. */
  named: boolean;
  /** Row of the newest merge that took this branch in; the arm bends into it there instead of ending in a paw. */
  mergedRow: number | null;
}

/** A merge: the merged-in parent's arm bends over to the merge commit. */
export interface Merge {
  from: string;
  to: string;
  branch: string;
}

export interface GitLayout {
  commits: LaidCommit[];
  arms: Arm[];
  merges: Merge[];
  lanes: number;
}

/** The default branch first, then older tips before newer ones, so a stacked branch keeps only its own commits. */
export function orderBranches(branches: GitBranch[], rowOf: Map<string, number>, defaultBranch?: string): GitBranch[] {
  const known = branches.filter((b) => rowOf.has(b.tip));
  const isDefault = (b: GitBranch) => b.name === defaultBranch || (!defaultBranch && (b.name === 'main' || b.name === 'master'));
  return [...known].sort((a, b) => {
    if (isDefault(a) !== isDefault(b)) return isDefault(a) ? -1 : 1;
    return (rowOf.get(b.tip) ?? 0) - (rowOf.get(a.tip) ?? 0) || a.name.localeCompare(b.name);
  });
}

export function layoutGit(commits: GitCommit[], branches: GitBranch[], defaultBranch?: string): GitLayout {
  const rowOf = new Map(commits.map((c, i) => [c.hash, i]));
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const owner = new Map<string, string>();
  const ordered = orderBranches(branches, rowOf, defaultBranch);
  const refs = new Map<string, string[]>();
  for (const b of branches) refs.set(b.tip, [...(refs.get(b.tip) ?? []), b.name]);

  const own = new Map<string, { rows: number[]; forkHash: string | null; open: boolean }>();
  const walk = (b: GitBranch) => {
    const rows: number[] = [];
    let hash: string | undefined = b.tip;
    let forkHash: string | null = null;
    let open = false;
    while (hash) {
      const c = byHash.get(hash);
      if (!c) { open = true; break; }
      const taken = owner.get(hash);
      if (taken !== undefined) { forkHash = hash; break; }
      owner.set(hash, b.name);
      rows.push(rowOf.get(hash)!);
      hash = c.parents[0];
      if (!hash) break;
    }
    own.set(b.name, { rows, forkHash, open });
  };
  ordered.forEach(walk);
  // History only reachable through a merge's other parents gets an unnamed arm of its own.
  const named = new Set(ordered.map((b) => b.name));
  for (const c of commits) {
    for (const p of c.parents.slice(1)) {
      if (!byHash.has(p) || owner.has(p)) continue;
      const anon = { name: `~${p.slice(0, 7)}`, tip: p };
      ordered.push(anon);
      walk(anon);
    }
  }
  const merges: Merge[] = [];
  for (const c of commits) for (const p of c.parents.slice(1)) if (byHash.has(p)) merges.push({ from: p, to: c.hash, branch: owner.get(p)! });
  const mergedAt = new Map<string, number>();
  for (const m of merges) mergedAt.set(m.branch, Math.min(mergedAt.get(m.branch) ?? Infinity, rowOf.get(m.to)!));

  // Greedy lane reuse, top to bottom: a lane is free again once the arm in it (and its join) has ended.
  // The default branch always takes lane 0.
  const spans = ordered.map((b, i) => ({ b, i, o: own.get(b.name)! })).filter((x) => x.o.rows.length > 0).map(({ b, i, o }) => {
    const tipRow = Math.min(...o.rows);
    const lastRow = Math.max(...o.rows);
    const reach = o.forkHash ? rowOf.get(o.forkHash)! : o.open ? commits.length : lastRow;
    return { b, i, o, tipRow, lastRow, reach, top: Math.min(tipRow, mergedAt.get(b.name) ?? Infinity) };
  });
  const laneEnds: number[] = [];
  const laneOf = new Map<string, number>();
  const arms: Arm[] = [];
  const byTop = [...spans].sort((x, y) => (x.i === 0 ? -1 : y.i === 0 ? 1 : x.top - y.top));
  for (const s of byTop) {
    // Leave one empty row between arms sharing a lane, so two arms never read as one long arm.
    let lane = laneEnds.findIndex((end) => end < s.top - 1);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(s.reach); } else laneEnds[lane] = s.reach;
    laneOf.set(s.b.name, lane);
  }
  for (const s of spans) {
    arms.push({ branch: s.b.name, lane: laneOf.get(s.b.name)!, coat: COATS[s.i % COATS.length], tipRow: s.tipRow, endRow: s.o.forkHash ? s.lastRow : s.reach, open: s.o.open, join: null, named: named.has(s.b.name), mergedRow: mergedAt.get(s.b.name) ?? null });
  }
  for (const arm of arms) {
    const fork = own.get(arm.branch)!.forkHash;
    if (fork) {
      const parentBranch = owner.get(fork)!;
      arm.join = { lane: laneOf.get(parentBranch) ?? 0, row: rowOf.get(fork)! };
    }
  }

  const laid = commits.map((c, row) => {
    const branch = owner.get(c.hash) ?? null;
    return { ...c, row, branch, lane: branch !== null ? laneOf.get(branch) ?? 0 : 0, refs: refs.get(c.hash) ?? [] };
  });
  return { commits: laid, arms, merges, lanes: Math.max(1, laneEnds.length) };
}
