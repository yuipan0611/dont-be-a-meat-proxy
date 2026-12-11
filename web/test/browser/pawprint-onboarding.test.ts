import type { AddressInfo } from 'node:net';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { createApp } from '../../src/server.ts';

test('both Hub logins preserve the provider controls and the tour remains a local demo', { timeout: 45_000 }, async t => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const app = createApp({
    origin, groupId: 'group-a', accounts: {}, data: {}, map: {},
    teams: { session: async () => null },
    providerConfig: { github: { clientId: 'fixture', clientSecret: 'fixture-only' } },
  });
  server.on('request', app.listeners('request')[0] as RequestListener);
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
  assert.equal(await desktop.getByRole('link', { name: /Pawprint/ }).getAttribute('href'), '/welcome');

  const tour = desktop.locator('[data-pp-tour]');
  const activeStep = tour.locator('[aria-current=step]');
  const clock = () => activeStep.locator('.pp-step-bar').evaluate(bar => {
    const progress = bar.getAnimations().find(animation => (animation as CSSAnimation).animationName === 'pp-progress');
    return progress ? { position: progress.currentTime as number, state: progress.playState } : null;
  });
  await tour.getByRole('button', { name: /暫停/ }).waitFor();
  await desktop.waitForFunction(() => document.querySelector('[aria-current=step] .pp-step-bar')
    ?.getAnimations().some(animation => (animation.currentTime as number) > 250));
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
    const teamGuide = mobile.getByRole('link', { name: /先看功能導覽/ });
    assert.equal(await teamGuide.getAttribute('href'), '/tour');
    assert.ok((await teamGuide.boundingBox()).y > box.y, 'try-the-tour remains secondary to login');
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
    const buttonTextSize = await art.locator('[data-pp-join]').evaluate(button => parseFloat(getComputedStyle(button).fontSize));
    assert.ok(buttonTextSize >= 12, `the ${width}px confirmation button uses at least 12px text`);
    await mobileTour.getByRole('button', { name: /建立 Agent/ }).click();
    const agentArt = mobileTour.locator('.pp-scene.is-active .pp-s5');
    await agentArt.waitFor();
    const labels = await agentArt.locator('.pp-row small').evaluateAll(nodes => nodes.map(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const card = node.parentElement.getBoundingClientRect();
      return {
        name: node.textContent,
        size: parseFloat(getComputedStyle(node).fontSize),
        inside: Array.from(range.getClientRects()).every(rect =>
          rect.left >= card.left - 1 && rect.right <= card.right + 1),
      };
    }));
    assert.equal(labels.length, 2);
    for (const { name, size, inside } of labels) {
      assert.ok(size >= 12 && inside, `the ${width}px Agent label "${name}" reads inside its card at 12px or larger`);
    }
    if (screenshots) {
      await agentArt.scrollIntoViewIfNeeded();
      await mobile.screenshot({ path: join(screenshots, `hub-team-mobile-${width}-agent.png`), animations: 'disabled' });
    }
    await mobile.goto(origin + '/login');
    const hubProvider = await mobile.getByRole('link', { name: /GitHub/ }).boundingBox();
    const hubGuide = mobile.getByRole('link', { name: /先看功能導覽/ });
    assert.ok(hubProvider && hubProvider.y + hubProvider.height <= 844, `the ${width}px Hub login is in the first viewport`);
    assert.equal(await hubGuide.getAttribute('href'), '/tour');
    assert.ok((await hubGuide.boundingBox()).y > hubProvider.y);

    await mobile.goto(origin + '/welcome#relay');
    const relay = mobile.locator('.relay');
    assert.equal(await relay.locator('.relay-toggle').getAttribute('data-state'), 'still');
    assert.equal(await relay.getByRole('button', { name: /開發 Agent/ }).getAttribute('aria-pressed'), 'true');
    assert.equal(await relay.evaluate(element => element.getAnimations({ subtree: true }).length), 0);
    await relay.getByRole('button', { name: /拍板發布/ }).click();
    await relay.getByRole('button', { name: '留到下一班' }).click();
    await relay.getByText(/示範：你選了「留到下一班」/).waitFor();
    await mobile.close();
  }

  const noScript = await browser.newPage({ javaScriptEnabled: false });
  await noScript.goto(origin + '/login?login=cancelled&returnTo=%2Fgit-boards%2Fmain');
  assert.equal(await noScript.getByRole('link', { name: /GitHub/ }).getAttribute('href'), '/auth/login/github?returnTo=%2Fgit-boards%2Fmain');
  assert.equal(await noScript.getByRole('link', { name: /nekonode/ }).getAttribute('href'), '/welcome');
  await noScript.getByText(/取消登入/).waitFor();
  assert.equal(await noScript.locator('main').count(), 1);
  await noScript.getByText(/有邀請連結/).click();
  await noScript.getByLabel('邀請網址').waitFor();
  await noScript.close();

  await desktop.goto(origin + '/welcome');
  await desktop.getByRole('link', { name: '功能導覽' }).click();
  await desktop.waitForURL(origin + '/tour');
  assert.equal(await desktop.locator('main').count(), 1);
  assert.equal(await desktop.getByRole('link', { name: /登入，開始建立小組/ }).getAttribute('href'), '/teams');
  await desktop.getByRole('button', { name: /從 Git 找到設計版本/ }).click();
  await desktop.getByRole('button', { name: '設計卡 V1–V3', exact: true }).click();
  const selectedScene = desktop.locator('.pp-scene.is-active');
  assert.equal(await selectedScene.locator('.pp-vcard').count(), 3);
  const selectedCommit = await selectedScene.locator('.pp-vcard.pp-is-picked code').textContent();
  assert.equal(await selectedScene.locator('.pp-note code').textContent(), selectedCommit);
  if (screenshots) await desktop.screenshot({ path: join(screenshots, 'hub-tour-design-versions.png'), fullPage: true, animations: 'disabled' });
  const citation = selectedScene.getByRole('button', { name: /便貼引用：查看提交/ });
  const requestsBeforeCitation = requests.length;
  await citation.focus();
  await desktop.keyboard.press('Enter');
  const detail = selectedScene.getByRole('region', { name: new RegExp(selectedCommit) });
  await detail.waitFor();
  assert.ok(await detail.evaluate(node => node === document.activeElement), 'keyboard focus moves to the opened commit');
  assert.match(await detail.textContent(), /確認加入/);
  if (screenshots) await desktop.screenshot({ path: join(screenshots, 'hub-tour-git-commit.png'), fullPage: true, animations: 'disabled' });
  await detail.getByRole('button', { name: /回版本線/ }).click();
  await detail.waitFor({ state: 'hidden' });
  assert.match(await desktop.evaluate(() => document.activeElement.getAttribute('aria-label')), new RegExp(selectedCommit));
  assert.equal(requests.length, requestsBeforeCitation, 'commit preview never contacts the backend');

  await desktop.getByRole('button', { name: /Agent 接力與需要人確認/ }).click();
  await desktop.getByRole('button', { name: /需要你確認/ }).click();
  assert.equal(await selectedScene.getByRole('link', { name: /看接力/ }).getAttribute('href'), '/welcome#relay');
  const priorRequests = requests.length;
  const approve = selectedScene.getByRole('button', { name: '核准' });
  const reject = selectedScene.getByRole('button', { name: '退回' });
  await approve.click();
  assert.equal(await approve.getAttribute('aria-pressed'), 'true');
  await reject.click();
  assert.equal(await approve.getAttribute('aria-pressed'), 'false');
  assert.equal(await reject.getAttribute('aria-pressed'), 'true');
  assert.equal(requests.length, priorRequests, 'guide decisions never contact the backend');
  assert.deepEqual(browserErrors, []);

  for (const width of [320, 390]) {
    const phone = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true });
    await phone.goto(origin + '/welcome');
    await phone.locator('.relay.is-running').waitFor();
    const pause = await phone.locator('.relay-toggle').boundingBox();
    assert.ok(pause && pause.y >= 0 && pause.y + pause.height <= 844,
      `the ${width}px homepage exposes Pause when the demo starts`);
    if (screenshots) await phone.screenshot({ path: join(screenshots, `hub-home-mobile-${width}-pause.png`), animations: 'allow' });
    await phone.close();
  }

  const landing = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await landing.goto(origin + '/welcome#relay');
  const relay = landing.locator('.relay');
  const toggle = relay.locator('.relay-toggle');
  const relayClock = () => relay.evaluate(element => {
    const animation = element.getAnimations({ subtree: true }).find(item => (item as CSSAnimation).animationName === 'relay-fill');
    return animation && { position: animation.currentTime as number, state: animation.playState };
  });
  await landing.waitForFunction(() => document.querySelector('.relay')
    ?.getAnimations({ subtree: true }).some(animation => (animation as CSSAnimation).animationName === 'relay-fill'
      && animation.playState === 'running' && (animation.currentTime as number) > 250));
  await toggle.click();
  const stopped = await relayClock();
  assert.equal(stopped.state, 'paused');
  assert.ok(stopped.position > 250, 'pause preserves progress in the current scene');
  await landing.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const frozen = await relayClock();
  assert.ok(Math.abs(frozen.position - stopped.position) < 50);
  await toggle.click();
  const onward = await relayClock();
  assert.ok(onward.position >= stopped.position, 'resume continues from the paused frame');
  await landing.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await landing.waitForFunction(() => !document.querySelector('.relay').classList.contains('is-running'));
  assert.equal((await relayClock()).state, 'paused');
  await landing.evaluate(() => {
    delete (document as { hidden?: boolean }).hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await landing.waitForFunction(() => document.querySelector<HTMLElement>('.relay-toggle')?.dataset.state === 'waiting', null, { timeout: 15_000 });
  const decision = relay.getByRole('button', { name: '現在發布' });
  assert.equal(await decision.getAttribute('aria-pressed'), 'false');
  if (screenshots) await landing.screenshot({ path: join(screenshots, 'hub-home-desktop-waiting.png'), animations: 'disabled' });
  const landingRequests = [];
  landing.on('request', request => landingRequests.push(request.method()));
  await decision.click();
  assert.equal(await decision.getAttribute('aria-pressed'), 'true');
  await relay.getByText(/示範.*現在發布/).waitFor();
  assert.ok(landingRequests.every(method => method === 'GET'), 'homepage decisions never write to the backend');
});
