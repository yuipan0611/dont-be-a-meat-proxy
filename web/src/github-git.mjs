// Git board data straight from GitHub's REST API, in the shape of GET /api/git-boards/:boardId/git:
//   { commits: [{ sha, parents, subject, author, authoredAt, url }], refs: [{ name, sha }], tags, nextOffset, total, remote, defaultBranch }
// The repo's branches are reported as refs/heads/* (a GitHub repo has no "local" vs "origin"), and HEAD is the
// default branch, like a fresh clone. TENTATIVE limits to stay inside the GitHub rate limit:
// up to 20 branches, 300 commits of the default branch and 100 per other branch, cached for 2 minutes per repo.
const API = 'https://api.github.com';
const MAX_BRANCHES = 20;
const DEFAULT_PAGES = 3;
const PAGE = 100;
const TTL = 120_000;
export const BOARD_PAGE = 100;

export class RepoUnavailableError extends Error {
  constructor(status) { super(`GitHub ${status}`); this.status = status; }
}

/** Newest first, every commit before its parents (what the lane layout expects). */
export function orderCommits(commits) {
  const byDate = [...commits].sort((a, b) => Date.parse(b.authoredAt) - Date.parse(a.authoredAt) || (a.sha < b.sha ? -1 : 1));
  const inSet = new Set(byDate.map((c) => c.sha));
  const waiting = new Map(byDate.map((c) => [c.sha, 0]));
  for (const c of byDate) for (const p of c.parents) if (inSet.has(p)) waiting.set(p, waiting.get(p) + 1);
  const out = [], done = new Set();
  while (out.length < byDate.length) {
    const next = byDate.find((c) => !done.has(c.sha) && waiting.get(c.sha) === 0) ?? byDate.find((c) => !done.has(c.sha));
    done.add(next.sha);
    out.push(next);
    for (const p of next.parents) if (inSet.has(p)) waiting.set(p, waiting.get(p) - 1);
  }
  return out;
}

export function createGitHubGit({ token = null, fetchImpl = fetch, now = () => Date.now() } = {}) {
  const cache = new Map();
  const get = async (path) => {
    const res = await fetchImpl(`${API}${path}`, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'hub-web', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new RepoUnavailableError(res.status);
    return res.json();
  };
  const commitOf = (c) => ({
    sha: c.sha,
    parents: (c.parents ?? []).map((p) => p.sha),
    subject: String(c.commit?.message ?? '').split('\n')[0].slice(0, 300),
    author: c.author?.login ?? c.commit?.author?.name ?? '未知',
    authoredAt: c.commit?.author?.date ?? c.commit?.committer?.date ?? new Date(0).toISOString(),
    url: typeof c.html_url === 'string' && c.html_url.startsWith('https://github.com/') ? c.html_url : null,
  });

  async function load(repo) {
    const info = await get(`/repos/${repo}`);
    const def = info.default_branch;
    // The default branch always gets a seat, even when it isn't on the first page of /branches.
    const main = await get(`/repos/${repo}/branches/${encodeURIComponent(def)}`);
    const others = (await get(`/repos/${repo}/branches?per_page=${PAGE}`)).filter((b) => b.name !== def);
    const kept = [{ name: def, commit: { sha: main.commit.sha } }, ...others.slice(0, MAX_BRANCHES - 1)];
    const tags = await get(`/repos/${repo}/tags?per_page=${PAGE}`).catch(() => []);
    const seen = new Map();
    for (const b of kept) {
      const pages = b.name === def ? DEFAULT_PAGES : 1;
      for (let page = 1; page <= pages; page++) {
        const list = await get(`/repos/${repo}/commits?sha=${encodeURIComponent(b.name)}&per_page=${PAGE}&page=${page}`);
        let fresh = 0;
        for (const c of list) if (!seen.has(c.sha)) { seen.set(c.sha, commitOf(c)); fresh++; }
        // A side branch that only repeats known history adds nothing more.
        if (list.length < PAGE || fresh === 0) break;
      }
    }
    const shown = new Set(seen.keys());
    return {
      commits: orderCommits([...seen.values()]),
      refs: [...kept.map((b) => ({ name: `refs/heads/${b.name}`, sha: b.commit.sha })), ...(kept[0]?.name === def ? [{ name: 'HEAD', sha: kept[0].commit.sha }] : [])],
      tags: tags.filter((t) => shown.has(t.commit?.sha)).map((t) => ({ name: t.name, sha: t.commit.sha })),
      remote: typeof info.html_url === 'string' ? info.html_url : repo,
      private: info.private === true,
      defaultBranch: def,
    };
  }

  return {
    /** One page of the board; offset counts commits. */
    async page(repo, offset = 0) {
      let hit = cache.get(repo);
      if (!hit || hit.expires <= now()) {
        hit = { data: load(repo), expires: now() + TTL };
        cache.set(repo, hit);
        hit.data.catch(() => cache.delete(repo));
      }
      const g = await hit.data;
      const commits = g.commits.slice(offset, offset + BOARD_PAGE);
      return { ...g, commits, nextOffset: offset + BOARD_PAGE < g.commits.length ? offset + BOARD_PAGE : null, total: g.commits.length };
    },
    /** What Hub's token sees of a repo, or null when it can't read it (used when a lead links it). */
    async repoInfo(repo) {
      try { const info = await get(`/repos/${repo}`); return { private: info.private === true }; } catch { return null; }
    },
  };
}
