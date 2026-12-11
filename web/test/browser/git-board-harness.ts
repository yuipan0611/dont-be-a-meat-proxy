// Runs the real Git board (the bundle built from git-board/src) against a small fake API in a browser.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { chromium, type Page } from 'playwright';

export interface BoardItem {
  id: string; type: string; text: string;
  x: number; y: number; w: number; h: number; version: number;
  tags?: string[];
}

const pub = new URL('../../git-board/public/', import.meta.url);
const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/board.css"><div id="root" style="height:100vh"></div>
<script type="module">import { mountBoard } from '/board.js'; mountBoard(document.getElementById('root'));</script>`;

export async function openGitBoard(t: TestContext, items: BoardItem[]): Promise<{ origin: string; tab: Page; errors: string[] }> {
  const snapshot = { revision: 3, conflicts: [], git: null, items };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(page);
    if (path === '/api/git-boards/main') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(snapshot));
    if (path === '/api/git-boards/main/events') return res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': open\n\n');
    if (path.startsWith('/api/')) return res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
    const body = /^\/[\w.-]+\.(js|css)$/.test(path) ? await readFile(new URL('.' + path, pub)).catch(() => null) : null;
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': path.endsWith('.js') ? 'text/javascript' : 'text/css' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const channel = process.env.L11_CHROME_CHANNEL;
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  tab.on('pageerror', (error) => errors.push(error.message));
  return { origin, tab, errors };
}
