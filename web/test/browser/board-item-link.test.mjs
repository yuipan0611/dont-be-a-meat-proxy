import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chromium } from 'playwright';

// 聊天收件匣的便利貼排在所有卡片左邊一欄，預設視角看不到。「到白板看」帶 #item=<便利貼 id>，
// 白板載入後要直接移到那張並選取；畫面已開著時改 hash 也要跟過去。
const pub = new URL('../../git-board/public/', import.meta.url);
const snapshot = { revision: 3, conflicts: [], git: null, items: [
  { id: 'n0', type: 'note', text: '未命名', x: 0, y: 0, w: 220, h: 140, version: 1 },
  { id: 'chat-1', type: 'note', text: '【決定】前端改用 React', tags: ['chat-inbox'], x: -320, y: 0, w: 260, h: 150, version: 1 },
  { id: 'chat-2', type: 'note', text: '【任務】完成登入頁', tags: ['chat-inbox'], x: -320, y: 900, w: 260, h: 150, version: 1 },
] };
const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/board.css"><div id="root" style="height:100vh"></div>
<script type="module">import { mountBoard } from '/board.js'; mountBoard(document.getElementById('root'));</script>`;

test('a #item link opens the git board on that note', { timeout: 60_000 }, async t => {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(page);
    if (path === '/api/git-boards/main') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(snapshot));
    if (path === '/api/git-boards/main/events') return res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': open\n\n');
    if (path.startsWith('/api/')) return res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
    const body = /^\/[\w.-]+\.(js|css)$/.test(path) ? await readFile(new URL('.' + path, pub)).catch(() => null) : null;
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': path.endsWith('.js') ? 'text/javascript' : 'text/css' }).end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const channel = process.env.L11_CHROME_CHANNEL;
  const browser = await chromium.launch({ ...(channel && { channel }) });
  t.after(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  const shown = id => tab.evaluate(id => {
    const card = document.querySelector(`[data-card="${id}"]`).getBoundingClientRect();
    const stage = document.querySelector('.gb-stage').getBoundingClientRect();
    const inside = card.left >= stage.left && card.right <= stage.right && card.top >= stage.top && card.bottom <= stage.bottom;
    return { inside, selected: document.querySelector(`[data-card="${id}"]`).classList.contains('is-selected') };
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
