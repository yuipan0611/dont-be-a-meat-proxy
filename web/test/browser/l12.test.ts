import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { localWorkspace } from '../helpers/l11-local.ts';

const artifacts = process.env.L12_ARTIFACT_DIR ?? resolve(import.meta.dirname, '../../../docs/ui');
const original = process.env.L12_ORIGINAL_URL;
const nativeWebMcp = process.env.L12_NATIVE_WEBMCP === '1';

test('whiteboard through hosted login on desktop and mobile', { timeout: 240_000 }, async t => {
  const { origin } = await localWorkspace(t, { architecture: true });
  const channel = process.env.L11_CHROME_CHANNEL;
  const browser = await chromium.launch({
    ...(channel && { channel }),
    ...(nativeWebMcp && { args: ['--enable-blink-features=WebMCP,WebMCPTesting'] }),
  });
  t.after(() => browser.close());
  await mkdir(artifacts, { recursive: true });

  const capture = async (page, name) => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: resolve(artifacts, 'l12-' + name + '.png'), animations: 'disabled' });
  };
  async function hostedPage(options, exposeTools = false) {
    const page = await browser.newPage({ locale: 'zh-TW', ...options });
    page.setDefaultTimeout(12_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    if (exposeTools && !nativeWebMcp) {
      await page.addInitScript(() => {
        const tools = {};
        (window as any).fixtureTools = tools;
        Object.defineProperty(document, 'modelContext', { value: {
          registerTool(tool, { signal }) {
            tools[tool.name] = tool;
            signal.addEventListener('abort', () => delete tools[tool.name], { once: true });
          },
        } });
      });
    }
    await page.route(origin + '/auth/login/github', async route => {
      const issued = await route.fetch({ maxRedirects: 0 });
      const authorization = new URL(issued.headers().location);
      assert.equal(authorization.origin, 'https://github.com');
      const callback = new URL(authorization.searchParams.get('redirect_uri'));
      callback.searchParams.set('code', '42');
      callback.searchParams.set('state', authorization.searchParams.get('state'));
      await route.fulfill({ response: issued, headers: { ...issued.headers(), location: callback.href } });
    });
    return page;
  }

  const card = page => page.locator('#infinite-board .react-flow__node[data-id="person"]');
  const position = page => card(page).evaluate(node => node.style.transform);
  const signIn = async page => {
    await page.waitForURL(url => url.pathname === '/login');
    for (const provider of ['Discord', 'GitHub', 'Google']) {
      await page.getByRole('link', { name: '使用 ' + provider + ' 登入' }).waitFor();
    }
    await page.getByRole('link', { name: '使用 GitHub 登入' }).click();
  };
  const openFromNavigation = async page => {
    await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '架構白板' }).click();
    await card(page).waitFor();
    assert.equal(new URL(page.url()).pathname, '/architecture');
    assert.equal(await page.locator('header').count(), 1);
    assert.equal(await page.locator('header img[src$="nekonode-round-face.svg"]').count(), 1);
    assert.equal(await page.locator('header a[href="/architecture"]').getAttribute('aria-current'), 'page');
  };
  const dragCard = async (page, touch = false) => {
    const start = await position(page);
    const box = await card(page).boundingBox();
    const x = Math.round(box.x + 35), y = Math.round(box.y + box.height / 2);
    if (touch) {
      const session = await page.context().newCDPSession(page);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (const delta of [12, 24, 36, 48]) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + delta, y: y + delta }] });
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await session.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60, y + 48, { steps: 10 });
      await page.mouse.up();
    }
    await page.waitForFunction(old =>
      document.querySelector<HTMLElement>('#infinite-board .react-flow__node[data-id="person"]').style.transform !== old, start);
    return start;
  };
  const fullscreen = async (page, name?: string) => {
    await page.getByRole('button', { name: '白板全螢幕', exact: true }).click();
    await page.getByRole('button', { name: '離開白板全螢幕' }).waitFor();
    await page.waitForFunction(() => {
      const body = document.querySelector('.board-body');
      const bounds = body.getBoundingClientRect();
      return bounds.width === innerWidth && bounds.height === innerHeight;
    });
    if (name) await capture(page, name);
    await page.getByRole('button', { name: '離開白板全螢幕' }).click();
    await page.getByRole('button', { name: '白板全螢幕', exact: true }).waitFor();
    await page.getByRole('navigation', { name: '主要導覽' }).waitFor();
  };

  const desktopOptions = { viewport: { width: 1440, height: 1000 } };
  const mobileOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const desktop = await hostedPage(desktopOptions, true);
  await desktop.goto(origin);
  await signIn(desktop);
  await desktop.getByRole('heading', { name: '總覽', exact: true }).waitFor();
  await openFromNavigation(desktop);
  await desktop.locator('[data-webmcp="ready"]').waitFor();
  await capture(desktop, 'desktop');
  const start = await dragCard(desktop);
  await desktop.getByRole('button', { name: '還原排版' }).click();
  assert.equal(await position(desktop), start);
  await card(desktop).locator('article').hover({ position: { x: 35, y: 35 } });
  await desktop.locator('.react-flow__edge.rf-edge-related').first().waitFor();
  await card(desktop).locator('article').click({ position: { x: 35, y: 35 } });
  const inspector = desktop.getByRole('complementary', { name: '零件詳細說明' });
  await inspector.waitFor();
  await card(desktop).locator('article').click({ position: { x: 35, y: 35 } });
  await inspector.waitFor({ state: 'hidden' });
  const minimap = desktop.getByRole('button', { name: '切換小地圖' });
  await minimap.click();
  await desktop.locator('.react-flow__minimap').waitFor();
  await minimap.click();
  await desktop.locator('.react-flow__minimap').waitFor({ state: 'detached' });
  await desktop.getByRole('button', { name: '打開 nekonode 協作主機 的白板' }).click();
  await desktop.locator('#architecture[data-page="vps"] .rf-group-frame[data-tone="core"]').waitFor();
  await desktop.getByRole('button', { name: '返回', exact: true }).click();
  await desktop.locator('#architecture[data-page="home"]').waitFor();
  await desktop.keyboard.press('Meta+k');
  await desktop.getByRole('combobox', { name: '命令面板搜尋' }).fill('Mac 交接到 Windows');
  await desktop.getByRole('option', { name: /Mac 交接給 Windows/ }).waitFor();
  await desktop.keyboard.press('Enter');
  await desktop.locator('#architecture[data-page="flow:handoff"]').waitFor();
  await desktop.getByRole('button', { name: '播放流程' }).click();
  await desktop.locator('.rf-signal-dot').first().waitFor({ state: 'attached', timeout: 7000 });
  await desktop.getByRole('button', { name: '暫停' }).click();
  await desktop.locator('.rf-signal-dot').first().waitFor({ state: 'detached' });
  await fullscreen(desktop, 'fullscreen');
  await desktop.getByRole('button', { name: '返回', exact: true }).click();
  await desktop.locator('#architecture[data-page="home"]').waitFor();

  const draftWrites = [];
  const watchWrites = request => { if (request.method() !== 'GET') draftWrites.push(request.url()); };
  desktop.on('request', watchWrites);
  const openDraft = desktop.getByRole('button', { name: '開啟設計草稿' });
  await openDraft.click();
  const draft = desktop.getByRole('dialog', { name: /設計草稿/ });
  await draft.locator('.react-flow__node[data-id="person"]').click();
  await draft.getByLabel('名稱').fill('L12 草稿測試');
  await draft.getByText('已存於本機', { exact: true }).waitFor();
  await draft.getByRole('button', { name: '返回架構圖' }).click();
  await desktop.reload();
  await openDraft.click();
  await draft.getByText('L12 草稿測試', { exact: true }).waitFor();
  await draft.getByRole('button', { name: '返回架構圖' }).click();
  desktop.off('request', watchWrites);
  assert.deepEqual(draftWrites, []);

  await desktop.locator('[data-webmcp="ready"]').waitFor();
  const execute = (page, name, input) => page.evaluate(async ({name, input, nativeWebMcp}) => {
    if (!nativeWebMcp) return (window as any).fixtureTools[name].execute(input);
    const ctx = (document as any).modelContext;
    const tool = (await ctx.getTools()).find(item => item.name === name);
    const result = await ctx.executeTool(tool, input);
    return typeof result === 'string' ? JSON.parse(result) : result;
  }, {name,input,nativeWebMcp});
  for (const [name, input] of [
    ['search_architecture', { query: 'Mac 交接到 Windows' }],
    ['get_architecture_page', { page_id: 'flow:handoff' }],
    ['open_architecture_page', { page_id: 'flow:handoff' }],
  ]) {
    const me = desktop.waitForResponse(response => new URL(response.url()).pathname === '/api/me');
    const result = await execute(desktop, name, input);
    assert.equal((await me).status(), 200);
    assert.equal(result.ok, true, JSON.stringify(result));
  }
  await desktop.locator('#architecture[data-page="flow:handoff"]').waitFor();
  await desktop.getByRole('button', { name: '登出' }).click();
  await desktop.waitForURL(url => url.pathname === '/login');

  const mobile = await hostedPage(mobileOptions);
  await mobile.goto(origin);
  await signIn(mobile);
  await openFromNavigation(mobile);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390);
  await capture(mobile, 'mobile');
  await dragCard(mobile, true);
  await mobile.getByRole('button', { name: '搜尋並跳到頁面' }).click();
  await mobile.getByRole('combobox', { name: '命令面板搜尋' }).fill('Mac 交接到 Windows');
  await mobile.getByRole('option', { name: /Mac 交接給 Windows/ }).click();
  await mobile.locator('#architecture[data-page="flow:handoff"]').waitFor();
  await fullscreen(mobile);
  await mobile.getByRole('button', { name: '返回', exact: true }).click();
  await mobile.locator('#architecture[data-page="home"]').waitFor();

  const visitor = await hostedPage(desktopOptions, true);
  await visitor.goto(origin + '/for-agents');
  await visitor.getByRole('link', { name: '開啟流程白板' }).click();
  await signIn(visitor);
  await visitor.waitForURL(url => url.pathname === '/architecture' && url.hash.includes('handoff'));
  await visitor.locator('#architecture[data-page="flow:handoff"]').waitFor();
  await visitor.locator('[data-webmcp="ready"]').waitFor();
  await visitor.context().clearCookies();
  const denied = visitor.waitForResponse(response => new URL(response.url()).pathname === '/api/me');
  const call = execute(visitor, 'get_architecture_page', {}).catch(error => {
    if (!error.message.includes('Execution context was destroyed')) throw error;
  });
  assert.equal((await denied).status(), 401);
  await visitor.waitForURL(url => url.pathname === '/login');
  const result = await call;
  if (result) assert.equal(result.error.code, 'SIGN_IN_REQUIRED');

  if (original) {
    for (const [name, options] of [['desktop', desktopOptions], ['mobile', mobileOptions]] as const) {
      const demo = await browser.newPage({ locale: 'zh-TW', ...options });
      await demo.goto(original);
      await card(demo).waitFor();
      await capture(demo, 'original-' + name);
      await demo.close();
    }
  }
});
