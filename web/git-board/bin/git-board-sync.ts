import { readGitSnapshotPages, type GitSnapshotHeader } from '../git.ts';

const MAX_BYTES = 10 * 1024 * 1024;

async function main() {
  const {
    GIT_BOARD_ORIGIN: origin,
    GIT_BOARD_REPO_PATH: repoPath,
    GIT_BOARD_TOKEN: token,
    GIT_BOARD_ID: boardId = 'main',
  } = process.env;
  if (!origin || !repoPath || !token) {
    throw new Error('Set GIT_BOARD_ORIGIN, GIT_BOARD_REPO_PATH and GIT_BOARD_TOKEN');
  }
  if (!/^[\x21-\x7E]+$/.test(token)) throw new Error('GIT_BOARD_TOKEN contains invalid characters');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(boardId)) throw new Error('Invalid GIT_BOARD_ID');
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Error('Invalid GIT_BOARD_ORIGIN');
  }
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('GIT_BOARD_ORIGIN must be an HTTPS or loopback HTTP origin');
  }

  const pages = readGitSnapshotPages(repoPath);
  const { value: metadata } = await pages.next() as IteratorYieldResult<GitSnapshotHeader>;
  const prefix = JSON.stringify(metadata).slice(0, -1) + ',"commits":[';
  const suffix = ']}';
  const parts = [prefix];
  let bytes = Buffer.byteLength(prefix) + Buffer.byteLength(suffix);
  if (bytes > MAX_BYTES) throw new Error('Git snapshot exceeds 10 MiB');
  for await (const page of pages) {
    const part = (parts.length > 1 ? ',' : '') + JSON.stringify(page).slice(1, -1);
    bytes += Buffer.byteLength(part);
    if (bytes > MAX_BYTES) throw new Error('Git snapshot exceeds 10 MiB');
    parts.push(part);
  }
  parts.push(suffix);

  let response;
  try {
    response = await fetch(new URL(`/api/git-boards/${boardId}/git/sync`, url), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: parts.join(''),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error('Git snapshot upload failed or attempted a redirect');
  }
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Git snapshot upload failed with HTTP ${response.status}`);
  console.log(`Uploaded ${metadata.total} commits to board ${boardId}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
