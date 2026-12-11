import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openGitBoard } from './git-board-harness.ts';

// 聊天收件匣的便利貼排在所有卡片左邊一欄，預設視角看不到。「到白板看」帶 #item=<便利貼 id>，
// 白板載入後要直接移到那張並選取；畫面已開著時改 hash 也要跟過去。
test('a #item link opens the git board on that note', { timeout: 60_000 }, async (t) => {
  const { origin, tab, errors } = await openGitBoard(t, [
    { id: 'n0', type: 'note', text: '未命名', x: 0, y: 0, w: 220, h: 140, version: 1 },
    { id: 'chat-1', type: 'note', text: '【決定】前端改用 React', tags: ['chat-inbox'], x: -320, y: 0, w: 260, h: 150, version: 1 },
    { id: 'chat-2', type: 'note', text: '【任務】完成登入頁', tags: ['chat-inbox'], x: -320, y: 900, w: 260, h: 150, version: 1 },
  ]);
  const shown = (id: string) => tab.evaluate((id) => {
    const card = document.querySelector(`[data-card="${id}"]`)!;
    const box = card.getBoundingClientRect();
    const stage = document.querySelector('.gb-stage')!.getBoundingClientRect();
    const inside = box.left >= stage.left && box.right <= stage.right && box.top >= stage.top && box.bottom <= stage.bottom;
    return { inside, selected: card.classList.contains('is-selected') };
  }, id);

  await tab.goto(origin + '/');
  await tab.waitForSelector('[data-card="chat-2"]');
  assert.deepEqual(await shown('chat-2'), { inside: false, selected: false }, 'off screen without a link');

  await tab.goto(origin + '/?load=2#item=chat-2');
  await tab.waitForSelector('[data-card="chat-2"].is-selected');
  assert.deepEqual(await shown('chat-2'), { inside: true, selected: true });

  await tab.evaluate(() => { location.hash = 'item=chat-1'; });
  await tab.waitForSelector('[data-card="chat-1"].is-selected');
  assert.deepEqual(await shown('chat-1'), { inside: true, selected: true });

  await tab.goto(origin + '/?load=3#item=gone');
  await tab.waitForSelector('[data-card="n0"]');
  assert.deepEqual(await shown('n0'), { inside: true, selected: false }, 'unknown ids keep the usual view');
  assert.deepEqual(errors, []);
});
