// Builds the Git board's browser code (git-board/src/*.ts) into git-board/public/board.js,
// the file the page loads from /git-board-assets/board.js. The output is generated and git-ignored.
import { build, type LogLevel } from 'esbuild';
import { fileURLToPath } from 'node:url';

const web = new URL('..', import.meta.url);

export async function buildGitBoard(outfile = fileURLToPath(new URL('git-board/public/board.js', web)), logLevel: LogLevel = 'info') {
  await build({
    entryPoints: [fileURLToPath(new URL('git-board/src/board.ts', web))],
    outfile,
    bundle: true,
    format: 'esm',
    target: ['es2022'],
    legalComments: 'none',
    logLevel,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildGitBoard();
