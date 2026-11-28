import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { projectItem } from '../../src/data.mjs';
import { createApp } from '../../src/server.mjs';

test('both work report views open the cited function in the source reader', { timeout: 30_000 }, async t => {
  const map = JSON.parse(await readFile(new URL('../../.generated/architecture.json', import.meta.url), 'utf8'));
  const symbolId = 'client/mail-client.mjs#validateWorkContext';
  const unknownSymbol = 'client/mail-client.mjs#removedFunction';
  const subject = '工作回報的函式來源';
  const item = projectItem({
    id: 42, subject, from: 'FixtureAgent', created_ts: new Date().toISOString(),
    body_md: JSON.stringify({
      kind: 'handoff', summary: '本機交接驗收',
      work_context: { symbols: [symbolId, unknownSymbol, symbolId] },
    }),
  }, map);
  const snapshot = { items: [item], issues: [], sources: {}, fetchedAt: item.createdAt };
  const server = createApp({
    map, groupId: 'fixture', origin: 'http://127.0.0.1', demo: true, pm: {},
    data: { snapshot: async () => snapshot, item: async (_, id) => id === item.id ? item : null },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.L11_CHROME_CHANNEL ?? 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'zh-TW' });
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());

  const assertSource = async () => {
    const reader = page.locator('.board-source');
    await reader.getByText('SHA-256 ' + map.symbols[symbolId].fileHash).waitFor();
    assert.match(await reader.locator('pre').innerText(), /function validateWorkContext/);
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('page'), 'code:' + symbolId);
  };
  const openSource = async container => {
    const link = container.getByRole('link', { name: symbolId, exact: true });
    await link.waitFor();
    assert.equal(await link.count(), 1);
    assert.equal(await container.getByText(unknownSymbol, { exact: true }).count(), 0);
    await link.press('Enter');
    await assertSource();
  };

  await page.goto(origin + '/items/42');
  await openSource(page.getByRole('article'));
  await page.reload();
  await assertSource();

  const activity = page.getByRole('button', { name: '交接與紀錄' });
  await activity.click();
  await page.locator('#activity-list').getByRole('button', { name: new RegExp(subject) }).click();
  const detail = page.getByRole('complementary', { name: '工作詳情' });
  assert.equal(await detail.getByText('尚未提供檔案路徑。').count(), 0);
  await openSource(detail);
  await activity.click();
  await detail.getByRole('heading', { name: subject }).waitFor();
});
