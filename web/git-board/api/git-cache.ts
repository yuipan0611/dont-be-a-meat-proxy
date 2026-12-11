import { readGitSnapshotPages, type GitCommitRow, type GitSnapshotHeader } from '../git.ts';
import { fail } from './operations.ts';

export const MAX_BYTES = 10 * 1024 * 1024;
const hash = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const remoteUrl = /^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/;

function valid(condition) {
  if (!condition) fail(400, 'Invalid Git snapshot');
}
function oid(s) { valid(typeof s === 'string' && hash.test(s)); return s; }
function str(s, max) {
  valid(typeof s === 'string' && s.length <= max && !s.includes('\0') && s.isWellFormed());
  return s;
}

export function gitCache(data) {
  valid(data && Array.isArray(data.commits) && Array.isArray(data.refs) && Array.isArray(data.tags));
  valid(Object.keys(data).every(key => ['commits','refs','tags','remote','total','head'].includes(key)));
  if (data.commits.length > 10000 || data.total > 10000) fail(413, 'Maximum 10000 commits');
  valid(data.total === data.commits.length && data.refs.length <= 20000 && data.tags.length <= 20000);
  const remote = data.remote;
  valid(remote === null || (typeof remote === 'string' && remote.length <= 1024 && remoteUrl.test(remote)
    && !['.', '..'].includes(remote.split('/').at(-1))));
  const commits = data.commits.map(c => {
    valid(c && Array.isArray(c.parents) && c.parents.length <= 1024);
    const sha = oid(c.sha);
    const url = remote ? remote + '/commit/' + sha : null;
    valid(c.url === null || c.url === url);
    const time = str(c.authoredAt, 40);
    valid(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(time) && Number.isFinite(Date.parse(time)));
    const date = time.slice(0,10);
    valid(new Date(date + 'T00:00:00Z').toISOString().slice(0,10) === date && Number(time.slice(11,13)) < 24);
    return { sha, parents: c.parents.map(oid), subject: str(c.subject, 65536), author: str(c.author, 2048),
      authoredAt: new Date(time).toISOString(), url: c.url };
  });
  const commitIds = new Set(commits.map(c => c.sha));
  valid(commitIds.size === commits.length);
  const head = data.head == null ? null : oid(data.head);
  valid(!head || commitIds.has(head));
  const refs = data.refs.map(r => {
    valid(r && typeof r.name === 'string' && r.name.startsWith('refs/') && !/[\s\x00-\x1f]/u.test(r.name));
    return { name: str(r.name, 1024), sha: oid(r.sha) };
  });
  const tags = data.tags.map(t => {
    valid(t && typeof t.annotated === 'boolean' && t.name && !/[\s\x00-\x1f]/u.test(t.name));
    return { name: str(t.name, 1024), sha: oid(t.sha), annotated: t.annotated };
  });
  return { commits, refs, tags, remote, total: commits.length, lastSyncAt: new Date().toISOString(), ...(head ? { head } : {}) };
}

export async function localCache(repoPath) {
  if (!repoPath) fail(503, 'No local repository configured');
  try {
    const pages = readGitSnapshotPages(repoPath);
    const { value } = await pages.next() as IteratorYieldResult<GitSnapshotHeader>;
    if (value.total > 10000) fail(413, 'Maximum 10000 commits');
    const data = { ...value, commits: [] };
    let bytes = Buffer.byteLength(JSON.stringify(data));
    for await (const page of pages) {
      bytes += Buffer.byteLength(JSON.stringify(page));
      if (bytes > MAX_BYTES) fail(413, 'Maximum Git snapshot size is 10 MiB');
      data.commits.push(...page as GitCommitRow[]);
    }
    return gitCache(data);
  } catch (error) {
    if (error.status) throw error;
    if (error.message === 'Git snapshot exceeds 10,000 commits') fail(413, 'Maximum 10000 commits');
    fail(503, 'Cannot read configured repository');
  }
}

export function gitPage(cache, offset, limit, includeLinked?) {
  const { commits = [], refs = [], tags = [], remote = null, lastSyncAt = null, total = 0, head } = cache ?? {};
  let end = offset + limit;
  if (offset === 0 && includeLinked) {
    const linked = new Set(includeLinked.filter(item => item.type === 'arrow')
      .flatMap(item => [item.fromSha, item.toSha].filter(Boolean)));
    if (linked.size) {
      const lastLinked = commits.findLastIndex(commit => linked.has(commit.sha));
      end = Math.max(end, Math.ceil((lastLinked + 1) / limit) * limit);
    }
  }
  return { commits: commits.slice(offset, end), refs, tags, remote, lastSyncAt, total, ...(head ? { head } : {}),
    nextOffset: end < total ? end : null };
}
