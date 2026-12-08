import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gitBoardUrl, parseTeamRoute, remoteLabel, toGitSnapshot } from '../ui/git/contract.ts';
import { layoutGit } from '../ui/git/lanes.ts';
import type { GitBoardPage } from '../ui/types.ts';

const page = (shas: string[], nextOffset: number | null): GitBoardPage => ({
  commits: shas.map((sha, i) => ({ sha, parents: shas[i + 1] ? [shas[i + 1]] : [], subject: sha, author: 'a', authoredAt: '2026-12-08T00:00:00Z', url: null })),
  refs: [{ name: 'refs/heads/main', sha: 'a' }, { name: 'refs/remotes/origin/main', sha: 'a' }, { name: 'HEAD', sha: 'a' }],
  tags: [], nextOffset, total: 4, remote: 'https://github.com/yuipan0611/pawprint-board.git',
});

test('routes: personal and team boards differ only by the URL prefix', () => {
  assert.deepEqual(parseTeamRoute('/', ''), { teamId: null, boardId: 'main' });
  assert.deepEqual(parseTeamRoute('/teams/team-1/boards/paws', ''), { teamId: 'team-1', boardId: 'paws' });
  assert.deepEqual(parseTeamRoute('/teams/team-1', '?board=b2'), { teamId: 'team-1', boardId: 'b2' });
  assert.deepEqual(parseTeamRoute('/teams/..%2F', '?board=<x>'), { teamId: null, boardId: 'main' });
  assert.equal(gitBoardUrl({ teamId: null, boardId: 'main' }), '/api/git-boards/main/git');
  assert.equal(gitBoardUrl({ teamId: 'team-1', boardId: 'main' }, 200), '/api/teams/team-1/git-boards/main/git?offset=200');
});

test('pages map to the layout and append without duplicates', () => {
  const first = toGitSnapshot(page(['a', 'b'], 2));
  assert.deepEqual(first.branches, [{ name: 'main', tip: 'a' }]);
  assert.equal(first.repo, 'yuipan0611/pawprint-board');
  assert.equal(first.nextOffset, 2);
  const both = toGitSnapshot({ ...page(['b', 'c', 'd'], null), commits: page(['b', 'c', 'd'], null).commits }, first);
  assert.deepEqual(both.commits.map((c) => c.hash), ['a', 'b', 'c', 'd']);
  const g = layoutGit(both.commits, both.branches, both.defaultBranch);
  assert.equal(g.arms[0].tipRow, 0);
  assert.equal(remoteLabel({ url: 'git@github.com:o/r.git' }), 'o/r');
  assert.equal(remoteLabel(42), undefined);
});
