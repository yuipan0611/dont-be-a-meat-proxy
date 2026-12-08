// Snapshots the repository's branch history for the cat-paw Git panel. Runs at build time only;
// the server never shells out to git. Without a .git directory (Docker build) it records why.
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
    return { name: ref.replace(/^refs\/(heads|remotes\/origin)\//, ''), tip };
  }).filter((b, i, all) => b.name !== 'HEAD' && all.findIndex((o) => o.name === b.name) === i);
}

export function snapshot(cwd = root) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const refs = parseRefs(git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes/origin'));
    const tips = [...new Set(refs.map((r) => r.tip))];
    const commits = parseLog(git('log', '--topo-order', `--max-count=${LIMIT}`, `--format=%H${SEP}%P${SEP}%an${SEP}%aI${SEP}%s%x1e`, ...tips));
    let defaultBranch = 'main';
    try { defaultBranch = git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').trim().replace(/^origin\//, ''); } catch {}
    let repo;
    try { repo = git('config', '--get', 'remote.origin.url').trim().replace(/^.*github\.com[/:]/, '').replace(/\.git$/, ''); } catch {}
    return { available: true, repo, defaultBranch, branches: refs, commits };
  } catch {
    return { available: false, message: '這次建置沒有 Git 歷史（例如 Docker 映像裡沒有 .git）。', branches: [], commits: [] };
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mkdir(resolve(web, '.generated'), { recursive: true });
  const value = snapshot();
  await writeFile(resolve(web, '.generated/git.json'), JSON.stringify(value));
  console.log(value.available ? `git snapshot: ${value.commits.length} commits, ${value.branches.length} branches` : 'git snapshot: unavailable');
}
