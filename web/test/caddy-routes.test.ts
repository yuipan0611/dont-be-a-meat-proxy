import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assets } from '../src/assets.ts';

// 正式機的系統 Caddy 只把 @project_guide 列出的路徑轉給 web；沒列到的路徑會落到私有驗證（401），
// 頁面就會因為載不到 JS/CSS 而一片空白。新增公開資源時要一起加進 deploy/web/caddy.routes。
const routes = readFileSync(new URL('../../deploy/web/caddy.routes', import.meta.url), 'utf8');
const line = routes.split('\n').find((l) => l.startsWith('@project_guide path '));
const patterns = line ? line.slice('@project_guide path '.length).trim().split(/\s+/) : [];
const allowed = (path: string) => patterns.some((p) => (p.endsWith('/*') ? path.startsWith(p.slice(0, -1)) : path === p));

test('every web asset is reachable through the Caddy allowlist', () => {
  assert.ok(patterns.length > 0, 'caddy.routes has an @project_guide path line');
  assert.deepEqual([...assets.keys()].filter((path) => !allowed(path)), []);
  assert.ok(allowed('/try'), 'the anonymous trial and authenticated save route reach Hub');
});
