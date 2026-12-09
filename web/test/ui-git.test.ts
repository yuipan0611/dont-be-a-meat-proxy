import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutGit, COATS } from '../ui/git/lanes.ts';
import type { GitCommit } from '../ui/types.ts';

// Shape of pawprint-board on 2026-12-08: main, a branch stacked on it, and a branch stacked on that.
const chain = (prefix: string, n: number, parentOfLast: string | null): GitCommit[] =>
  Array.from({ length: n }, (_, i) => ({ hash: `${prefix}${i}`, parents: i < n - 1 ? [`${prefix}${i + 1}`] : parentOfLast ? [parentOfLast] : [], subject: `${prefix} ${i}`, author: 'a', date: '2026-12-08T00:00:00Z' }));
const commits = [...chain('p', 2, 'c0'), ...chain('c', 10, 'm0'), ...chain('m', 5, null)];
const branches = [
  { name: 'claude/pawprint-git-paws', tip: 'p0' },
  { name: 'claude/pawprint-cli-pawmcp', tip: 'c0' },
  { name: 'main', tip: 'm0' },
];

test('stacked branches each own only their own commits and join where they forked', () => {
  const g = layoutGit(commits, branches, 'main');
  const arm = (name: string) => g.arms.find((a) => a.branch === name)!;
  assert.deepEqual([arm('main').lane, arm('main').tipRow, arm('main').endRow, arm('main').join], [0, 12, 16, null]);
  assert.deepEqual([arm('claude/pawprint-cli-pawmcp').lane, arm('claude/pawprint-cli-pawmcp').tipRow, arm('claude/pawprint-cli-pawmcp').endRow, arm('claude/pawprint-cli-pawmcp').join], [2, 2, 11, { lane: 0, row: 12 }]);
  assert.deepEqual([arm('claude/pawprint-git-paws').lane, arm('claude/pawprint-git-paws').endRow, arm('claude/pawprint-git-paws').join], [1, 1, { lane: 2, row: 2 }]);
  assert.equal(g.lanes, 3);
  assert.deepEqual(g.commits.filter((c) => c.refs.length).map((c) => [c.row, c.refs[0]]), [[0, 'claude/pawprint-git-paws'], [2, 'claude/pawprint-cli-pawmcp'], [12, 'main']]);
  assert.equal(arm('main').coat, COATS[0]);
});

test('a lane is reused once an earlier arm has ended, and a truncated history stays open', () => {
  // main: m0..m3 (parent outside the loaded window); a: a0 off m0; b: b0 off m2 (tip below a's join)
  const cs: GitCommit[] = [
    { hash: 'a0', parents: ['m0'], subject: '', author: '', date: '' },
    { hash: 'm0', parents: ['m1'], subject: '', author: '', date: '' },
    { hash: 'm1', parents: ['m2'], subject: '', author: '', date: '' },
    { hash: 'b0', parents: ['m2'], subject: '', author: '', date: '' },
    { hash: 'm2', parents: ['older'], subject: '', author: '', date: '' },
  ];
  const g = layoutGit(cs, [{ name: 'main', tip: 'm0' }, { name: 'a', tip: 'a0' }, { name: 'b', tip: 'b0' }], 'main');
  const lane = (n: string) => g.arms.find((x) => x.branch === n)!;
  assert.equal(lane('main').open, true);
  assert.equal(lane('a').lane, 1);
  assert.equal(lane('b').lane, 1);
  assert.equal(g.lanes, 2);
});

test('branches whose tips are outside the loaded commits are skipped', () => {
  const g = layoutGit(chain('m', 3, null), [{ name: 'main', tip: 'm0' }, { name: 'gone', tip: 'zzz' }]);
  assert.deepEqual(g.arms.map((a) => a.branch), ['main']);
});
