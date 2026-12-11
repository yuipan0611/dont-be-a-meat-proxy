import type { AddressInfo } from 'node:net';
// L-14：聊天頁的使用者流程（demo 模式，瀏覽器內假資料；不需要資料庫或 Mail）。
// 驗證新手最在意的事：送出後看得到「傳送中 → 已送達 → 已讀」，失敗時能重試，危險內容會被擋並說明原因。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const web = fileURLToPath(new URL('../../', import.meta.url));
const artifacts = process.env.L14_ARTIFACT_DIR ?? resolve(web, '../docs/ui');
const freePort = () => new Promise(done => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });

test('chat page user flow: delivered and read lights, retry, secret guard, IME-safe Enter', { timeout: 180_000 }, async t => {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  const demo = spawn(process.execPath, ['src/demo.ts'], { cwd: web, env: { ...process.env, DEMO_PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => demo.kill());
  await new Promise<void>((done, fail) => { demo.stdout.on('data', d => String(d).includes('DEMO ONLY') && done()); demo.on('exit', c => fail(Error('demo exited ' + c))); });
  const browser = await chromium.launch({ channel: process.env.L11_CHROME_CHANNEL ?? 'chrome' });
  t.after(() => browser.close());
  await mkdir(artifacts, { recursive: true });
  const errors = [];
  const open = async (name, options) => {
    const context = await browser.newContext({ locale: 'zh-TW', timezoneId: 'Asia/Taipei', ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on('pageerror', e => errors.push(name + ': ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(name + ' console: ' + m.text()); });
    await page.goto(origin + '/chat');
    return page;
  };
  const shot = (page, name) => page.screenshot({ path: resolve(artifacts, 'l14-' + name + '.png'), animations: 'disabled' });

  // ---- 手機：清單 → 對話 ----
  const page = await open('mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const rows = page.locator('.chat-row');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 4);
  // 有新訊息的對話有綠點；頭像是我們的貓咪
  const windows = page.locator('.chat-row', { hasText: '我的 Windows' });
  assert.equal(await windows.locator('.chat-dot').count(), 1);
  assert.match(await windows.locator('img').getAttribute('src'), /^\/brand\/cats\/calico\.png$/);
  assert.equal(await page.locator('.chat-row', { hasText: 'Ann 的 Mac' }).locator('.is-status').textContent(), '已送達 ');
  await shot(page, 'mobile-list');

  await windows.click();
  await page.locator('#chat-peer-name', { hasText: '我的 Windows' }).waitFor();
  await page.locator('.chat-msg').first().waitFor();
  assert.ok(await page.locator('.chat-day', { hasText: '今天' }).count() >= 1, '依日期分段');
  assert.match(await page.locator('.chat-status.is-read').first().textContent(), /^已讀 \d\d:\d\d$/, '已讀要附時間');

  // ---- 送出：傳送中（貓咪走路）→ 已送達 → 已讀 ----
  const input = page.locator('#chat-input');
  assert.equal(await page.locator('#chat-send').isDisabled(), true, '空白時送出鈕不能按');
  await input.fill('好，我現在開始改手機版的排版！');
  await input.press('Enter');
  const mine = page.locator('.chat-msg.is-mine').last();
  await mine.locator('.chat-status.is-sending', { hasText: '傳送中' }).waitFor();
  assert.equal(await mine.locator('.chat-walker').count(), 1, '傳送中要有自己的貓咪在走路');
  assert.equal(await input.inputValue(), '', '送出後清空輸入框');
  await shot(page, 'mobile-sending');
  await mine.locator('.chat-status.is-delivered', { hasText: '已送達' }).waitFor();
  await shot(page, 'mobile-delivered');
  await page.locator('.chat-msg.is-mine').last().locator('.chat-status.is-read', { hasText: '已讀' }).waitFor({ timeout: 20_000 });
  await shot(page, 'mobile-read');

  // ---- 失敗 → 點一下重試 → 成功（同一則訊息，不會重複）----
  await input.fill('這則第一次會失敗');
  await input.press('Enter');
  const failed = page.locator('.chat-status.is-failed');
  await failed.waitFor();
  assert.match(await failed.textContent(), /連不上 nekonode，沒有送出。 點這裡重試/);
  await shot(page, 'mobile-failed');
  const before = await page.locator('.chat-msg.is-mine').count();
  await failed.click();
  await page.locator('.chat-msg.is-mine').last().locator('.chat-status.is-delivered').waitFor();
  assert.equal(await page.locator('.chat-msg.is-mine').count(), before, '重試不會多出一則');

  // ---- 疑似密碼：擋下並說明，點一下把文字放回輸入框 ----
  await input.fill('資料庫密碼：hunter2');
  await input.press('Enter');
  const secret = page.locator('.chat-status.is-failed', { hasText: '密碼或金鑰' });
  await secret.waitFor();
  await secret.click();
  assert.equal(await input.inputValue(), '資料庫密碼：hunter2');
  assert.equal(await page.locator('.chat-status.is-failed').count(), 0);

  // ---- 輸入法選字中的 Enter 不會送出；Shift+Enter 換行 ----
  await input.fill('');
  await input.fill('選字中');
  await input.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
  assert.equal(await input.inputValue(), '選字中');
  await input.press('Shift+Enter');
  assert.match(await input.inputValue(), /\n$/);
  await input.fill('');

  // ---- 返回清單：剛看過的對話不再有綠點 ----
  await page.locator('#chat-back').click();
  await rows.first().waitFor();
  assert.equal(await page.locator('.chat-row', { hasText: '我的 Windows' }).locator('.chat-dot').count(), 0);

  // ---- 電腦：兩欄 ----
  const desk = await open('desktop', { viewport: { width: 1280, height: 800 } });
  await desk.locator('.chat-row', { hasText: 'Ann 的 Mac' }).click();
  await desk.locator('.chat-msg').first().waitFor();
  assert.ok(await desk.locator('.chat-list').isVisible() && await desk.locator('.chat-thread').isVisible(), '電腦上清單與對話並排');
  await shot(desk, 'desktop');

  // ---- 深色模式 ----
  const dark = await open('dark', { viewport: { width: 390, height: 844 }, isMobile: true, colorScheme: 'dark', deviceScaleFactor: 2 });
  await dark.locator('.chat-row', { hasText: '我的 Windows' }).click();
  await dark.locator('.chat-msg').first().waitFor();
  await shot(dark, 'mobile-dark');

  assert.deepEqual(errors, []);
});
