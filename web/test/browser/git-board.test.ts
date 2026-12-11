import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openGitBoard } from './git-board-harness.ts';

// The Git board is written in TypeScript (git-board/src) and served as one esbuild bundle.
// This checks that the bundle mounts, draws the notes, and opens a note in the inspector.
test('the git board bundle mounts and opens a note', { timeout: 60_000 }, async (t) => {
  const { origin, tab, errors } = await openGitBoard(t, [
    { id: 'n0', type: 'note', text: '第一張', x: 0, y: 0, w: 220, h: 140, version: 1 },
    { id: 'n1', type: 'note', text: '第二張', x: 260, y: 0, w: 220, h: 140, version: 1 },
  ]);
  await tab.goto(origin + '/');
  await tab.waitForSelector('[data-card="n1"]');
  assert.equal(await tab.locator('[data-card]').count(), 2);

  await tab.click('[data-card="n1"]');
  await tab.waitForSelector('[data-card="n1"].is-selected');
  assert.equal(await tab.locator('.gb-side textarea').first().inputValue(), '第二張');
  assert.deepEqual(errors, []);
});
