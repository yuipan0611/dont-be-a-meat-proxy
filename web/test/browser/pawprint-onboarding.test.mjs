import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { createApp } from '../../src/server.mjs';

test('both Hub logins preserve the provider controls and the tour remains a local demo', { timeout: 45_000 }, async t => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const app = createApp({
    origin, groupId: 'group-a', accounts: {}, data: {}, map: {},
    teams: { session: async () => null },
    providerConfig: { github: { clientId: 'fixture', clientSecret: 'fixture-only' } },
  });
  server.on('request', app.listeners('request')[0]);
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const browser = await chromium.launch({ channel: process.env.PAWPRINT_CHROME_CHANNEL || 'chrome' });
  t.after(() => browser.close());
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  desktop.setDefaultTimeout(5500);
  const screenshots = process.env.PAWPRINT_DESIGN_TEST_DIR;
  const browserErrors = [];
  desktop.on('pageerror', error => browserErrors.push(error.message));
  const teamResponse = await desktop.goto(origin + '/teams?cancelled=1');
  assert.equal(teamResponse.status(), 200);
  assert.match(teamResponse.headers()['content-security-policy'], /script-src 'self'/);
  await desktop.getByText(/已取消登入/).waitFor();
  assert.equal(await desktop.locator('main').count(), 1);
  assert.equal(await desktop.getByRole('link', { name: /GitHub/ }).getAttribute('href'), '/auth/team-login/github');

  const tour = desktop.locator('[data-pp-tour]');
  const activeStep = tour.locator('[aria-current=step]');
  const clock = () => activeStep.locator('.pp-step-bar').evaluate(bar => {
    const progress = bar.getAnimations().find(animation => animation.animationName === 'pp-progress');
    return progress ? { position: progress.currentTime, state: progress.playState } : null;
  });
  await tour.getByRole('button', { name: /暫停/ }).waitFor();
  await desktop.waitForFunction(() => document.querySelector('[aria-current=step] .pp-step-bar')
    ?.getAnimations().some(animation => animation.currentTime > 250));
  const activeBefore = await activeStep.getAttribute('data-pp-step');
  await tour.getByRole('button', { name: /暫停/ }).click();
  await desktop.waitForFunction(() => document.querySelector('[aria-current=step] .pp-step-bar')
    ?.getAnimations().some(animation => animation.playState === 'paused'));
  const paused = await clock();
  assert.equal(paused.state, 'paused');
  assert.ok(paused.position > 250);
  assert.equal(await activeStep.getAttribute('data-pp-step'), activeBefore);
  await tour.getByRole('button', { name: /繼續播放/ }).click();
  const resumed = await clock();
  assert.ok(resumed && resumed.position >= paused.position, 'resume continues the current progress animation');

  await tour.getByRole('button', { name: /確認加入/, exact: false }).first().click();
  const confirmation = tour.locator('[data-pp-join]');
  const requests = [];
  desktop.on('request', request => requests.push(request.url()));
  await confirmation.click();
  assert.equal(await confirmation.getAttribute('aria-pressed'), 'true');
  assert.equal(requests.length, 0, 'demo confirmation never contacts the backend');
  if (screenshots) await desktop.screenshot({ path: join(screenshots, 'hub-team-desktop-confirmed.png'), animations: 'disabled' });
  assert.deepEqual(browserErrors, []);

  for (const width of [320, 390]) {
    const mobile = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, reducedMotion: 'reduce' });
    mobile.setDefaultTimeout(5500);
    await mobile.goto(origin + '/teams');
    const provider = mobile.getByRole('link', { name: /GitHub/ });
    const box = await provider.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 844, `the ${width}px login is in the first viewport`);
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), width);
    const mobileTour = mobile.locator('[data-pp-tour]');
    await mobileTour.getByRole('button', { name: /播放/ }).waitFor({ state: 'attached' });
    await mobileTour.locator('[data-pp-step="3"]').focus();
    await mobile.keyboard.press('Enter');
    const art = mobileTour.locator('#pp-scene-3 .pp-scene-art');
    await art.waitFor();
    await mobile.waitForFunction(() => getComputedStyle(document.querySelector('#pp-scene-3')).opacity === '1');
    const marker = art.locator('.pp-s4-note');
    if (await marker.count() && await marker.isVisible()) {
      const [inside, stage] = await Promise.all([marker.boundingBox(), art.boundingBox()]);
      assert.ok(inside.x >= stage.x - 1 && inside.x + inside.width <= stage.x + stage.width + 1, `the ${width}px confirmation note fits the illustrated stage`);
    }
    if (screenshots) {
      await art.scrollIntoViewIfNeeded();
      await mobile.screenshot({ path: join(screenshots, `hub-team-mobile-${width}-confirmation.png`), animations: 'disabled' });
    }
    await mobile.close();
  }

  const noScript = await browser.newPage({ javaScriptEnabled: false });
  await noScript.goto(origin + '/login?login=cancelled&returnTo=%2Fgit-boards%2Fmain');
  assert.equal(await noScript.getByRole('link', { name: /GitHub/ }).getAttribute('href'), '/auth/login/github?returnTo=%2Fgit-boards%2Fmain');
  await noScript.getByText(/取消登入/).waitFor();
  assert.equal(await noScript.locator('main').count(), 1);
  await noScript.getByText(/有邀請連結/).click();
  await noScript.getByLabel('邀請網址').waitFor();
  await noScript.close();
});
