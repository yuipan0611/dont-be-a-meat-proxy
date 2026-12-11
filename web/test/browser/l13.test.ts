import type { AddressInfo } from 'node:net';
// L-13：在真的瀏覽器裡，用真的自架 draw.io 走一次「設計草稿 → draw.io 編輯 → 儲存並退出 → 回到草稿 → 重新整理仍在」。
// 需要先跑 node scripts/fetch-drawio.mjs；沒有安裝 draw.io 時略過。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const web = fileURLToPath(new URL('../../', import.meta.url));
const drawioDir = process.env.HUB_DRAWIO_DIR ?? resolve(web, '.generated/drawio');
const artifacts = process.env.L13_ARTIFACT_DIR ?? resolve(web, '../docs/ui');
const freePort = () => new Promise(done => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });

test('design draft round-trips through the self-hosted draw.io editor', { timeout: 240_000, skip: !existsSync(resolve(drawioDir, 'index.html')) && '尚未安裝 draw.io（node scripts/fetch-drawio.mjs）' }, async t => {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  const demo = spawn(process.execPath, ['src/demo.ts'], { cwd: web, env: { ...process.env, DEMO_PORT: String(port), HUB_DRAWIO_DIR: drawioDir }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => demo.kill());
  await new Promise<void>((done, fail) => { demo.stdout.on('data', d => String(d).includes('DEMO ONLY') && done()); demo.on('exit', code => fail(Error('demo exited ' + code))); });
  const browser = await chromium.launch({ channel: process.env.L11_CHROME_CHANNEL ?? 'chrome' });
  t.after(() => browser.close());
  await mkdir(artifacts, { recursive: true });
  const shot = (page, name) => page.screenshot({ path: resolve(artifacts, 'l13-' + name + '.png'), animations: 'disabled' });

  const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors = [], external = [], drawioOnBoardLoad = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    const u = new URL(r.url());
    if (u.origin !== origin && !['data:', 'blob:'].includes(u.protocol)) external.push(u.origin + u.pathname);
  });

  // 1. 白板本身載入時，不能下載任何 draw.io 檔案（用到才載入）。
  page.on('request', r => { if (r.url().includes('/drawio/')) drawioOnBoardLoad.push(r.url()); });
  await page.goto(origin + '/');
  await page.getByRole('button', { name: '開啟設計草稿' }).click();
  await page.getByRole('button', { name: /用 draw\.io 編輯/ }).waitFor();
  assert.deepEqual(drawioOnBoardLoad, [], '白板與設計草稿開啟時不應下載 draw.io');
  const before = await page.locator('[data-draft-node]').count();
  assert.ok(before > 0, '設計草稿應有從架構圖帶入的元件');

  // 2. 開 draw.io，確認看得到草稿內容與「儲存並退出」按鈕。
  await page.getByRole('button', { name: /用 draw\.io 編輯/ }).click();
  const drawio = page.frameLocator('iframe[title="draw.io 編輯器"]');
  await drawio.locator('.geDiagramContainer').waitFor({ timeout: 60_000 });
  const saveExit = drawio.getByRole('button', { name: '儲存並退出' });
  await saveExit.waitFor();
  await page.waitForTimeout(800);
  await shot(page, 'drawio-desktop');

  // 3. 在 draw.io 裡真的新增一個圖形並輸入文字。
  await drawio.locator('.geSidebarContainer a.geItem').first().click();
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  // 等 draw.io 的文字編輯框真的出現再打字，否則第一個字會被吃掉。
  await drawio.locator('.mxCellEditor').waitFor();
  await page.keyboard.type('L13 新元件');
  await drawio.locator('.geDiagramContainer').click({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(300);
  await saveExit.click();

  // 4. 回到設計草稿：多了一個元件，文字正確，並顯示已帶回的提示。
  await page.getByText('已帶回 draw.io 的修改', { exact: false }).waitFor();
  await page.locator('[data-draft-node]', { hasText: 'L13 新元件' }).waitFor();
  assert.equal(await page.locator('[data-draft-node]').count(), before + 1);
  await page.getByText('已存於本機').waitFor();
  await shot(page, 'draft-after-drawio');

  // 5. 重新整理後再開草稿，新元件仍在（存在 IndexedDB）。
  // 網址帶 #draft=1，重新整理後設計草稿會自動重新開啟。
  await page.reload();
  await page.locator('dialog[open]').waitFor();
  await page.locator('[data-draft-node]', { hasText: 'L13 新元件' }).waitFor();

  // 6. 再開一次 draw.io：沿用上次存回的原始圖檔，新元件也在；按「退出」不改變草稿。
  await page.getByRole('button', { name: /用 draw\.io 編輯/ }).click();
  await drawio.locator('.geDiagramContainer').waitFor({ timeout: 60_000 });
  await drawio.getByText('L13 新元件').first().waitFor();
  await drawio.getByRole('button', { name: '退出', exact: true }).click();
  await page.locator('iframe[title="draw.io 編輯器"]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-draft-node]').count(), before + 1);

  // 7. 手機寬度：可以開啟、看得到退出按鈕、可以關閉。
  const phone = await browser.newContext({ locale: 'zh-TW', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await phone.newPage();
  mobile.setDefaultTimeout(20_000);
  mobile.on('pageerror', e => errors.push('mobile: ' + e.message));
  await mobile.goto(origin + '/');
  await mobile.getByRole('button', { name: '開啟設計草稿' }).click();
  await mobile.getByRole('button', { name: /用 draw\.io 編輯/ }).click();
  const mdrawio = mobile.frameLocator('iframe[title="draw.io 編輯器"]');
  await mdrawio.locator('.geDiagramContainer').waitFor({ timeout: 60_000 });
  await mobile.waitForTimeout(800);
  await shot(mobile, 'drawio-mobile');
  await mdrawio.getByRole('button', { name: '退出', exact: true }).click();
  await mobile.locator('iframe[title="draw.io 編輯器"]').waitFor({ state: 'detached' });

  assert.deepEqual(errors, []);
  assert.deepEqual([...new Set(external)], [], 'draw.io 不應連到任何外部網站');
});
