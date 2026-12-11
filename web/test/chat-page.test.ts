import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.ts';
import { catCoats } from '../src/assets.mjs';

async function demoServer(t) {
  const server = createApp({ map: { nodes: [], edges: [] }, groupId: 'group-a', demo: true, origin: 'http://127.0.0.1',
    data: { async snapshot() { return { items: [] }; } } });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
  return path => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
}

test('chat page is an installable app-like shell', async t => {
  const get = await demoServer(t);
  const page = await get('/chat');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /data-demo="1"/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /<script type="module" src="\/chat\.js">/);
  assert.match(html, /aria-label="返回聊天清單"/);
  const manifest = await (await get('/manifest.webmanifest')).json();
  assert.equal(manifest.start_url, '/chat');
  assert.equal(manifest.display, 'standalone');
});

test('every cat coat has an avatar and a walking sprite', async t => {
  const get = await demoServer(t);
  assert.equal(catCoats.length, 9);
  for (const id of catCoats) {
    for (const path of [`/brand/cats/${id}.png`, `/brand/cats/${id}-walk.png`]) {
      const r = await get(path);
      assert.equal(r.status, 200, path);
      assert.equal(r.headers.get('content-type'), 'image/png');
    }
  }
  assert.equal((await get('/brand/cats/../server.mjs')).status, 404);
});
