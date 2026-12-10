import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { localCache } from '../api/git-cache.mjs';

const [repo, output, ...extra] = process.argv.slice(2);
if (!repo || !output || extra.length) {
  console.error('Usage: node web/git-board/bin/git-board-export.mjs <repo-path> <new-snapshot.json>');
  process.exitCode = 2;
} else {
  try {
    const { lastSyncAt, ...snapshot } = await localCache(resolve(repo));
    await writeFile(output, JSON.stringify(snapshot) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(`Exported ${snapshot.total} commits and ${snapshot.refs.length} refs.`);
  } catch (error) {
    console.error(error.code === 'EEXIST' ? 'Output file already exists.' : 'Could not export the Git snapshot: ' + error.message);
    process.exitCode = 1;
  }
}
