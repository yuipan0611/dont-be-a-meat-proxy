import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitHubGit, orderCommits, RepoUnavailableError } from '../src/github-git.mjs';

const gh = (sha, parents, date, msg = sha) => ({ sha, parents: parents.map((p) => ({ sha: p })), commit: { message: `${msg}\n\nbody`, author: { name: 'n', date } }, author: { login: 'yui' }, html_url: `https://github.com/o/r/commit/${sha}` });

test('commits come newest first and always before their parents', () => {
  const c = (sha, parents, t) => ({ sha, parents, authoredAt: new Date(t).toISOString() });
  // b's clock is behind its parent a: date order alone would put a first.
  const out = orderCommits([c('a', [], 2000), c('b', ['a'], 1000), c('m', ['b', 'x'], 3000), c('x', ['a'], 1500)]);
  const at = (s) => out.findIndex((x) => x.sha === s);
  assert.equal(out[0].sha, 'm');
  for (const [child, parent] of [['b', 'a'], ['m', 'b'], ['m', 'x'], ['x', 'a']]) assert.ok(at(child) < at(parent), `${child} before ${parent}`);
});

test('reads branches, tags and history from GitHub into the board contract, cached', async () => {
  const calls = [];
  const routes = {
    '/repos/o/r': { default_branch: 'main', html_url: 'https://github.com/o/r', private: false },
    // The default branch isn't on the first page: it is fetched on its own.
    '/repos/o/r/branches/main': { name: 'main', commit: { sha: 'm2' } },
    '/repos/o/r/branches?per_page=100': [{ name: 'feat', commit: { sha: 'f1' } }],
    '/repos/o/r/tags?per_page=100': [{ name: 'v1', commit: { sha: 'm1' } }, { name: 'old', commit: { sha: 'zz' } }],
    '/repos/o/r/commits?sha=main&per_page=100&page=1': [gh('m2', ['m1'], '2026-12-09T03:00:00Z'), gh('m1', [], '2026-12-09T01:00:00Z')],
    '/repos/o/r/commits?sha=feat&per_page=100&page=1': [gh('f1', ['m1'], '2026-12-09T02:00:00Z', 'feat: x'), gh('m1', [], '2026-12-09T01:00:00Z')],
  };
  let clock = 0;
  const src = createGitHubGit({ token: 't', now: () => clock, fetchImpl: async (url, init) => {
    const path = url.replace('https://api.github.com', '');
    calls.push(path);
    assert.equal(init.headers.Authorization, 'Bearer t');
    return routes[path] ? new Response(JSON.stringify(routes[path])) : new Response('{}', { status: 404 });
  } });
  const page = await src.page('o/r');
  assert.deepEqual(page.commits.map((c) => c.sha), ['m2', 'f1', 'm1']);
  assert.deepEqual(page.commits[1], { sha: 'f1', parents: ['m1'], subject: 'feat: x', author: 'yui', authoredAt: '2026-12-09T02:00:00Z', url: 'https://github.com/o/r/commit/f1' });
  assert.deepEqual(page.refs, [{ name: 'refs/heads/main', sha: 'm2' }, { name: 'refs/heads/feat', sha: 'f1' }, { name: 'HEAD', sha: 'm2' }]);
  assert.deepEqual(page.tags, [{ name: 'v1', sha: 'm1' }]);
  assert.equal(page.defaultBranch, 'main');
  assert.equal(page.total, 3);
  assert.equal(page.nextOffset, null);
  const n = calls.length;
  await src.page('o/r', 0);
  assert.equal(calls.length, n, 'served from cache');
  clock = 121_000;
  await src.page('o/r', 0);
  assert.ok(calls.length > n, 'refreshed after two minutes');
  await assert.rejects(src.page('o/missing'), RepoUnavailableError);
  assert.equal(page.private, false);
  assert.deepEqual(await src.repoInfo('o/r'), { private: false });
  assert.equal(await src.repoInfo('o/missing'), null);
});
