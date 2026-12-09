// MOCK SOURCE for local preview: snapshots this checkout's history in the shape of the Hub Git board
// API (GET /api/git-boards/:boardId/git). The real Hub serves that route from its own store; this
// file only lets `npm run demo` draw a true tree. Runs at build time; the server never shells out.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(web, '..');
const LIMIT = 200;
const SEP = '\x1f';

export function parseLog(text) {
  return text.split('\x1e').map((s) => s.trim()).filter(Boolean).map((line) => {
    const [hash, parents, author, date, subject] = line.split(SEP);
    return { hash, parents: parents ? parents.split(' ') : [], author, date, subject };
  });
}

export function parseRefs(text) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [ref, tip] = l.split(' ');
    return { name: ref, tip };
  }).filter((b, i, all) => all.findIndex((o) => o.name === b.name) === i);
}

export function snapshot(cwd = root) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    // Full ref names (refs/heads/x, refs/remotes/origin/x) plus HEAD, so the UI can tell local from remote like Git Graph.
    const refs = parseRefs(git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes'));
    try { refs.push({ name: 'HEAD', tip: git('rev-parse', 'HEAD').trim() }); } catch {}
    const tips = [...new Set(refs.map((r) => r.tip))];
    let remote = null;
    try { remote = git('config', '--get', 'remote.origin.url').trim(); } catch {}
    const web = remote && /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(remote)?.[1];
    const commits = parseLog(git('log', '--topo-order', `--max-count=${LIMIT}`, `--format=%H${SEP}%P${SEP}%an${SEP}%aI${SEP}%s%x1e`, ...tips))
      .map((c) => ({ sha: c.hash, parents: c.parents, subject: c.subject, author: c.author, authoredAt: c.date, url: web ? `https://github.com/${web}/commit/${c.hash}` : null }));
    let tags = [];
    try { tags = parseRefs(git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/tags')).map((t) => ({ name: t.name.replace(/^refs\/tags\//, ''), sha: t.tip })); } catch {}
    return { commits, refs: refs.map((r) => ({ name: r.name, sha: r.tip })), tags, nextOffset: null, total: commits.length, remote: web ?? remote };
  } catch {
    return { commits: [], refs: [], tags: [], nextOffset: null, total: 0, remote: null };
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mkdir(resolve(web, '.generated'), { recursive: true });
  // MOCK_GIT_REPO=/path/to/checkout previews another repo's tree (e.g. pawprint-board) in the demo.
  const value = snapshot(process.env.MOCK_GIT_REPO || root);
  await writeFile(resolve(web, '.generated/git.json'), JSON.stringify(value));
  console.log(`git snapshot (mock source): ${value.commits.length} commits, ${value.refs.length} refs`);
}
