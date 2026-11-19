import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { localWorkspace } from '../helpers/l11-local.mjs';

const artifacts = resolve(import.meta.dirname, '../../../docs/ui');
test('GitHub sign-in through project management and notifications on desktop and mobile', { timeout: 240_000 }, async t => {
  const fixture = await localWorkspace(t, { architecture: true });
  const browser = await chromium.launch({ headless: true,
    ...(process.env.L11_CHROME_CHANNEL ? { channel: process.env.L11_CHROME_CHANNEL } : {}) });
  t.after(() => browser.close());

  async function pageAt(viewport, mobile = false) {
    const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'zh-TW' });
    page.setDefaultTimeout(10_000);
    if (process.env.L11_TRACE_STATUS === '1') {
      page.on('response', response => console.log(response.status(), new URL(response.url()).pathname));
      page.on('requestfailed', request => console.log(request.failure()?.errorText, new URL(request.url()).pathname));
    }
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== fixture.origin) return route.abort();
      if (url.pathname !== '/auth/login/github') return route.continue();
      const issued = await route.fetch({ maxRedirects: 0 });
      assert.equal(issued.status(), 302);
      const authorization = new URL(issued.headers().location);
      assert.equal(authorization.origin, 'https://github.com');
      assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
      const callback = new URL(authorization.searchParams.get('redirect_uri'));
      callback.searchParams.set('code', '42');
      callback.searchParams.set('state', authorization.searchParams.get('state'));
      return route.fulfill({ response: issued, headers: { ...issued.headers(), location: callback.href } });
    });
    await page.goto(fixture.origin);
    assert.equal(new URL(page.url()).pathname, '/login');
    await page.getByRole('link', { name: '隱私權政策' }).first().waitFor();
    return page;
  }

  const desktop = await pageAt({ width: 1440, height: 1040 });
  const capture = (page, name) => page.screenshot({ path: resolve(artifacts, 'l11-' + name + '.png'), fullPage: true });
  await capture(desktop, 'login-desktop');
  await desktop.getByRole('link', { name: '隱私權政策' }).first().click();
  await desktop.getByRole('heading', { name: 'nekonode 隱私權政策' }).waitFor();
  await capture(desktop, 'privacy-desktop');
  await desktop.goBack();
  await desktop.getByRole('link', { name: '使用 GitHub 登入' }).click();
  await desktop.getByRole('heading', { name: '總覽', exact: true }).waitFor();
  const nav = desktop.getByRole('navigation', { name: '主要導覽' });
  await desktop.getByRole('link', { name: '裝置設定流程已完成' }).first().click();
  await desktop.getByText('裝置設定已完成。接下來請在 Windows 驗證安裝與收件。').waitFor();
  await nav.getByRole('link', { name: '任務', exact: true }).click();
  await desktop.getByLabel('任務標題').fill('驗證 Windows 安裝步驟');
  await desktop.getByLabel('任務內容').fill('完成一次全新安裝，核對首次啟動與 Mail 收件。');
  await desktop.locator('#new-task').getByLabel('指派給').selectOption({ label: '林以安' });
  assert.equal(await desktop.getByLabel('同步建立 GitHub Issue').isDisabled(), true);
  await desktop.getByRole('button', { name: '送出任務' }).click();
  const task = desktop.getByRole('article').filter({ has: desktop.getByRole('heading', { name: '驗證 Windows 安裝步驟' }) });
  await task.waitFor();
  await task.getByLabel('狀態').selectOption('doing');
  await task.getByRole('button', { name: '儲存任務' }).click();
  await task.locator('.doing').waitFor();
  await nav.getByRole('link', { name: '總覽', exact: true }).click();
  await desktop.getByRole('heading', { name: '進行中的任務' }).waitFor();
  await capture(desktop, 'dashboard-desktop');

  await nav.getByRole('link', { name: '專案助理' }).click();
  await desktop.getByLabel('你的問題').fill('最近交接的下一步是什麼？');
  await desktop.getByRole('button', { name: '送出問題' }).click();
  const answer = desktop.getByRole('status');
  await answer.getByText(/下一步是驗證 Windows/).waitFor();
  assert.match(await answer.textContent(), new RegExp('依據：#' + fixture.handoff.messageId + '.*台北'));
  await capture(desktop, 'assistant-desktop');

  await nav.getByRole('link', { name: '決策', exact: true }).click();
  const decision = desktop.getByRole('article').filter({ hasText: '採用同一份專案資料' });
  await decision.getByRole('button', { name: '確認決策' }).click();
  await decision.getByText('已確認').waitFor();
  await decision.getByText(/寫回 Mail #/).waitFor();
  await capture(desktop, 'decisions-desktop');

  await nav.getByRole('link', { name: '通知', exact: true }).click();
  const notice = desktop.getByRole('listitem').filter({ hasText: '裝置設定流程已完成' });
  await notice.getByRole('button', { name: '標為已讀' }).click();
  await notice.waitFor({ state: 'detached' });
  await desktop.reload();
  assert.equal(await notice.count(), 0);
  await capture(desktop, 'notifications-desktop');

  await nav.getByRole('link', { name: '帳號設定' }).click();
  await desktop.getByRole('button', { name: '關閉 Discord 私訊通知' }).click();
  await desktop.getByRole('button', { name: '也用 Discord 私訊通知' }).waitFor();
  await nav.getByRole('link', { name: '架構白板' }).click();
  await desktop.locator('#workspace').waitFor();
  assert.equal(await desktop.title(), 'nekonode · 架構白板');

  const mobile = await pageAt({ width: 390, height: 844 }, true);
  await capture(mobile, 'login-mobile');
  await mobile.getByRole('link', { name: '使用 GitHub 登入' }).click();
  await mobile.getByRole('heading', { name: '總覽', exact: true }).waitFor();
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390);
  await capture(mobile, 'dashboard-mobile');
  await mobile.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '任務', exact: true }).click();
  await mobile.getByRole('heading', { name: '驗證 Windows 安裝步驟' }).waitFor();
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390);
  await capture(mobile, 'tasks-mobile');
});
