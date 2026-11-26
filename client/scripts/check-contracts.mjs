import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const output = await mkdtemp(join(tmpdir(), 'dbmp-contract-'));
try {
  const run = args => {
    const result = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', ...args], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('TypeScript check failed');
  };
  run(['-p', 'tsconfig.json', '--outDir', output]);
  run(['--strict', '--noEmit', '--target', 'ES2022', '--module', 'NodeNext', 'contracts/handoff.type-test.mts']);
  if (await readFile(join(output, 'handoff.mjs'), 'utf8') !== await readFile('generated/handoff.mjs', 'utf8')) {
    throw new Error('Generated runtime differs: run npm run build:contracts');
  }
} finally { await rm(output, { recursive: true, force: true }); }
