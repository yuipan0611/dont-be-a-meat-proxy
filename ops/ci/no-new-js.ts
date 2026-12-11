// CI 檢查：本專案不再新增手寫的 JavaScript（AGENTS.md「程式語言」）。
// 每個進 git 的 .js/.mjs/.cjs/.jsx 都必須列在 legacy-js.txt；清單只減不增。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const listPath = 'ops/ci/legacy-js.txt';
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const legacy: string[] = readFileSync(`${root}/${listPath}`, 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'));
const tracked: string[] = execFileSync('git', ['ls-files', '-z', '--', '*.js', '*.mjs', '*.cjs', '*.jsx'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

const listed = new Set(legacy);
const present = new Set(tracked);
const added = tracked.filter((file) => !listed.has(file));
const gone = legacy.filter((file) => !present.has(file));
const lines = (files: string[]) => files.map((file) => `  ${file}`).join('\n');

if (added.length) {
  console.error(`有新的 JavaScript 檔。本專案不再新增手寫的 JS，請改寫成 .ts／.tsx（見 AGENTS.md「程式語言」）：\n${lines(added)}`);
}
if (gone.length) {
  console.error(`${listPath} 列了已經不存在的檔案。轉成 TypeScript 後請刪掉這幾行：\n${lines(gone)}`);
}
if (added.length || gone.length) process.exit(1);
console.log(`OK：沒有新的 JS 檔，還有 ${tracked.length} 個舊檔待轉。`);
