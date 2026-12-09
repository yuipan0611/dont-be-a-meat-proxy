import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgesByCommit, parseRef, toGitSnapshot, viewSnapshot } from '../ui/git/contract.ts';
import { layoutGit } from '../ui/git/lanes.ts';
import type { GitBoardPage } from '../ui/types.ts';

// Shape of Yui's screenshot (2026-12-09): feat merges origin/dev; dev and frontend fork from main.
const c = (sha: string, parents: string[], subject = sha) => ({ sha, parents, subject, author: 'a', authoredAt: '2026-12-09T01:00:00+08:00', url: null });
const page: GitBoardPage = {
  commits: [c('f2', ['f1']), c('f1', ['mg']), c('mg', ['api', 'd3'], 'Merge origin/dev into feat'), c('api', ['fe']), c('d3', ['d2']), c('d2', ['m0']), c('fe', ['m0']), c('m0', [])],
  refs: [
    { name: 'refs/heads/feat', sha: 'f2' }, { name: 'refs/remotes/origin/feat', sha: 'f2' },
    { name: 'refs/heads/api', sha: 'api' },
    { name: 'refs/remotes/origin/dev', sha: 'd3' },
    { name: 'refs/heads/frontend', sha: 'fe' }, { name: 'refs/remotes/origin/frontend', sha: 'fe' },
    { name: 'refs/heads/main', sha: 'm0' }, { name: 'refs/remotes/origin/main', sha: 'm0' }, { name: 'refs/remotes/origin/HEAD', sha: 'm0' },
    { name: 'HEAD', sha: 'f2' },
  ],
  tags: [{ name: 'v0.1', sha: 'api' }], nextOffset: null, total: 8, remote: null,
};

test('refs: full names and the origin/ short form are read as Git Graph would', () => {
  assert.deepEqual(parseRef('refs/remotes/upstream/dev', 'x'), { kind: 'remote', remote: 'upstream', name: 'dev', sha: 'x' });
  assert.deepEqual(parseRef('origin/dev', 'x'), { kind: 'remote', remote: 'origin', name: 'dev', sha: 'x' });
  assert.deepEqual(parseRef('feat/api', 'x'), { kind: 'local', name: 'feat/api', sha: 'x' });
  assert.equal(parseRef('refs/notes/x', 'x'), null);
});

test('badges merge local and remote on the same commit, and keep remote-only and tags apart', () => {
  const snap = toGitSnapshot(page);
  const b = badgesByCommit(snap.refs!);
  assert.deepEqual(b.get('f2'), [{ kind: 'branch', name: 'feat', local: true, remotes: ['origin'] }]);
  assert.deepEqual(b.get('d3'), [{ kind: 'branch', name: 'dev', local: false, remotes: ['origin'] }]);
  assert.deepEqual(b.get('api')!.map((x) => x.kind), ['branch', 'tag']);
  assert.ok(b.get('m0')!.some((x) => x.kind === 'head' && x.remotes[0] === 'origin'));
  assert.equal(snap.head, 'f2');
  assert.deepEqual(snap.branches.map((x) => x.name).sort(), ['api', 'dev', 'feat', 'frontend', 'main']);
});

test('the merge commit gets a side arm from the merged branch, which keeps its own lane', () => {
  const snap = toGitSnapshot(page);
  const g = layoutGit(snap.commits, snap.branches, snap.defaultBranch);
  assert.deepEqual(g.merges, [{ from: 'd3', to: 'mg', branch: 'dev' }]);
  const lane = (n: string) => g.arms.find((a) => a.branch === n)!.lane;
  const at = (h: string) => g.commits.find((x) => x.hash === h)!;
  assert.notEqual(lane('dev'), at('mg').lane);
  // dev's lane is reserved from the merge row down, so no other arm sits under the side arm.
  for (const a of g.arms) if (a.branch !== 'dev' && a.lane === lane('dev')) assert.ok(a.endRow < at('mg').row || a.tipRow > at('d2').row);
});

test('history only reachable through a merge gets an unnamed arm, not lane 0', () => {
  const snap = toGitSnapshot({ ...page, refs: page.refs.filter((r) => !r.name.endsWith('/dev')) });
  const g = layoutGit(snap.commits, snap.branches, snap.defaultBranch);
  const anon = g.arms.find((a) => !a.named)!;
  assert.equal(anon.branch, '~d3');
  assert.equal(g.commits.find((x) => x.hash === 'd2')!.branch, '~d3');
});

test('branch filter and remote toggle keep only what the chosen refs reach', () => {
  const snap = toGitSnapshot(page);
  const noRemote = viewSnapshot(snap, { branch: null, remotes: false });
  assert.ok(!noRemote.branches.some((b) => b.name === 'dev'));
  assert.ok(noRemote.commits.some((x) => x.hash === 'd3'), 'still reachable through the merge');
  const fe = viewSnapshot(snap, { branch: 'frontend', remotes: true });
  assert.deepEqual(fe.commits.map((x) => x.hash), ['fe', 'm0']);
  assert.deepEqual(fe.branches.map((b) => b.name), ['frontend']);
});

test('local and remote tips that differ keep separate lanes so the divergence is drawn', () => {
  const div: GitBoardPage = {
    commits: [c('r1', ['b']), c('l1', ['b']), c('b', ['a']), c('a', [])],
    refs: [{ name: 'refs/heads/main', sha: 'l1' }, { name: 'refs/remotes/origin/main', sha: 'r1' }, { name: 'HEAD', sha: 'l1' }],
    tags: [], nextOffset: null, total: 4, remote: null,
  };
  const snap = toGitSnapshot(div);
  assert.deepEqual(snap.branches.map((b) => [b.name, b.tip]), [['main', 'l1'], ['origin/main', 'r1']]);
  const g = layoutGit(snap.commits, snap.branches, snap.defaultBranch);
  const r1 = g.commits.find((x) => x.hash === 'r1')!;
  assert.equal(r1.branch, 'origin/main');
  assert.notEqual(r1.lane, g.commits.find((x) => x.hash === 'l1')!.lane);
  // Same tip: still one lane.
  assert.deepEqual(toGitSnapshot(page).branches.filter((b) => b.name.endsWith('main')).map((b) => b.name), ['main']);
});
