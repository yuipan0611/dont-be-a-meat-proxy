import { spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';

const MAX_OUTPUT = 8 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function git(repoPath: string, args: string[], input = '', expectedMissing = false): Promise<Buffer> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn('git', ['--no-pager', '--no-replace-objects', '-C', repoPath, ...args], {
      env: {
        ...env,
        GIT_OPTIONAL_LOCKS: '0',
        GIT_NO_LAZY_FETCH: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_GRAFT_FILE: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        LC_ALL: 'C',
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const chunks = [];
    let size = 0;
    const stop = (message) => {
      child.kill('SIGKILL');
      reject(new Error(message));
    };
    const timer = setTimeout(() => stop('Git history read timed out'), TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) {
        stop('Git history exceeded the output limit');
        return;
      }
      chunks.push(chunk);
    });
    child.stdin.on('error', () => {});
    child.on('error', () => {
      clearTimeout(timer);
      reject(new Error('Git could not be started'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks));
      else if (code === 1 && expectedMissing) resolve(Buffer.alloc(0));
      else reject(new Error(`Git ${args[0]} failed`));
    });
    child.stdin.end(input);
  });
}

function githubRemote(raw) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+)\/([\w.-]+)\/?$/i.exec(raw.trim());
  if (!match) return null;
  const repository = match[2].replace(/\.git$/i, '');
  if (!repository || repository === '.' || repository === '..') return null;
  return `https://github.com/${match[1]}/${repository}`;
}

function readParents(batch, shas) {
  let position = 0;
  return shas.map((sha) => {
    const end = batch.indexOf(10, position);
    const [oid, type, size] = batch.toString('ascii', position, end).split(' ');
    const length = Number(size);
    const start = end + 1;
    const next = start + length;
    const headersEnd = batch.indexOf('\n\n', start);
    if (end < 0 || oid !== sha || type !== 'commit' || !Number.isSafeInteger(length)
        || length < 1 || headersEnd < start || headersEnd >= next || batch[next] !== 10) {
      throw new Error('Invalid Git commit object');
    }
    position = next + 1;
    return batch.toString('ascii', start, headersEnd).split('\n')
      .filter((line) => line.startsWith('parent '))
      .map((line) => line.slice(7));
  });
}

function validateRepoPath(repoPath) {
  if (typeof repoPath !== 'string' || !isAbsolute(repoPath) || repoPath.includes('\0')) {
    throw new TypeError('repoPath must be an absolute host-configured path');
  }
}

async function captureRoots(repoPath) {
  const [refBuffer, headBuffer, remoteBuffer] = await Promise.all([
    git(repoPath, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)']),
    git(repoPath, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], '', true),
    git(repoPath, ['config', '--local', '--no-includes', '--get', 'remote.origin.url'], '', true),
  ]);
  const remote = githubRemote(remoteBuffer.toString('utf8'));
  const refs = [];
  const tags = [];
  const roots = new Set();
  const resolvedHead = headBuffer.toString('ascii').trim();
  const head = OID.test(resolvedHead) ? resolvedHead : null;
  if (head) roots.add(head);
  const refRows = refBuffer.toString('utf8').split('\n').filter(Boolean)
    .map((line) => line.split('\0'));
  const nestedTags = refRows.filter((row) => row[4] === 'tag');
  if (nestedTags.length) {
    const dereferenced = await git(repoPath, ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
      nestedTags.map((row) => `${row[1]}^{}\n`).join(''));
    const rows = dereferenced.toString('ascii').trimEnd().split('\n');
    nestedTags.forEach((row, index) => {
      const [sha, type] = rows[index]?.split(' ') ?? [];
      if (!OID.test(sha ?? '') || !['commit', 'tree', 'blob'].includes(type)) {
        throw new Error('Unable to resolve annotated Git tag');
      }
      row[3] = sha;
      row[4] = type;
    });
  }
  for (const [name, object, type, peeled, peeledType] of refRows) {
    const annotated = type === 'tag';
    const objectSha = annotated ? peeled : object;
    const objectType = annotated ? peeledType : type;
    refs.push({ name, sha: object });
    if (name.startsWith('refs/tags/')) {
      tags.push({ name: name.slice('refs/tags/'.length), sha: objectSha, annotated });
    }
    if (objectType === 'commit' && OID.test(objectSha)) roots.add(objectSha);
  }
  const input = [...roots].sort().map((sha) => `${sha}\n`).join('');
  return { input, refs, tags, remote, head };
}

async function readCommits(repoPath, input, remote, selection) {
  if (!input) return [];
  const page = await git(repoPath, ['log', '--stdin', ...selection, '--encoding=UTF-8',
    '--no-notes', '--no-show-signature', '--no-decorate', '--no-color',
    '--no-patch', '--no-ext-diff', '-z', '--format=%H%x00%s%x00%an%x00%aI'], input);
  const fields = page.toString('utf8').split('\0');
  fields.pop();
  if (fields.length % 4 !== 0) throw new Error('Invalid Git log output');
  const shas = fields.filter((_, index) => index % 4 === 0);
  if (!shas.length) return [];
  if (shas.some((sha) => !OID.test(sha))) throw new Error('Invalid Git commit ID');
  const batch = await git(repoPath, ['cat-file', '--batch'], shas.join('\n') + '\n');
  const parents = readParents(batch, shas);
  return shas.map((sha, index) => ({
    sha,
    parents: parents[index],
    subject: fields[index * 4 + 1],
    author: fields[index * 4 + 2],
    authoredAt: fields[index * 4 + 3],
    url: remote ? `${remote}/commit/${sha}` : null,
  }));
}

export async function readGitHistory({ repoPath, offset = 0, limit = 200 }: { repoPath?: string; offset?: number; limit?: number } = {}) {
  validateRepoPath(repoPath);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2_147_483_647
      || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new RangeError('Git page requires a nonnegative offset and a limit from 1 to 200');
  }
  const { input, refs, tags, remote, head } = await captureRoots(repoPath);
  const [count, commits] = await Promise.all([
    input ? git(repoPath, ['rev-list', '--count', '--stdin'], input) : '0',
    readCommits(repoPath, input, remote, ['--topo-order', `--skip=${offset}`, `--max-count=${limit}`]),
  ]);
  const total = Number(count.toString('ascii').trim());
  const next = offset + commits.length;
  return {
    commits, refs, tags, lastSyncAt: new Date().toISOString(), remote, total,
    ...(head ? { head } : {}),
    nextOffset: commits.length && next < total ? next : null,
  };
}

export interface GitCommitRow { sha: string; parents: string[]; subject: string; author: string; authoredAt: string; url: string | null }
export interface GitSnapshotHeader {
  refs: { name: string; sha: string }[];
  tags: { name: string; sha: string; annotated: boolean }[];
  remote: string | null;
  total: number;
  head?: string;
}

/** Yields the header first, then pages of up to 200 commits in topological order. */
export async function* readGitSnapshotPages(repoPath: string): AsyncGenerator<GitSnapshotHeader | GitCommitRow[], void> {
  validateRepoPath(repoPath);
  const { input, refs, tags, remote, head } = await captureRoots(repoPath);
  const order = input
    ? await git(repoPath, ['rev-list', '--topo-order', '--max-count=10001', '--stdin'], input)
    : Buffer.alloc(0);
  const shas = order.toString('ascii').split('\n').filter(Boolean);
  const total = shas.length;
  if (total > 10_000) throw new Error('Git snapshot exceeds 10,000 commits');
  if (shas.some((sha) => !OID.test(sha))) throw new Error('Invalid Git commit ID');
  yield { refs, tags, remote, total, ...(head ? { head } : {}) };
  for (let offset = 0; offset < total; offset += 200) {
    const expected = shas.slice(offset, offset + 200);
    const page = await readCommits(repoPath, expected.join('\n') + '\n', remote, ['--no-walk=unsorted']);
    if (page.length !== expected.length || page.some(({ sha }, index) => sha !== expected[index])) {
      throw new Error('Git snapshot commit order changed during reading');
    }
    yield page;
  }
}
