import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { stagingDirFor } from '../scripts/fetch-drawio.mjs';

// 正式機的 /tmp 跟 /var/lib 不在同一個磁碟，跨磁碟 rename 會 EXDEV。暫存資料夾必須和目的地同一層。
test('draw.io staging dir is created next to the destination (same filesystem, no EXDEV)', t => {
  const root = mkdtempSync(join(tmpdir(), 'drawio-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'drawio', 'v1');
  const work = stagingDirFor(target);
  assert.equal(dirname(work), dirname(target));
  assert.ok(existsSync(work));
  assert.notEqual(work, target);
});
