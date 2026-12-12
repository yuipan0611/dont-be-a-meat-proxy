import type { AddressInfo } from 'node:net';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { projectItem } from '../../src/data.ts';
import { createApp } from '../../src/server.ts';

test('work reports show unmatched components and open cited function snapshots', { timeout: 30_000 }, async t => {
  const map = JSON.parse(await readFile(new URL('../../.generated/architecture.json', import.meta.url), 'utf8'));
  const symbolId = 'client/mail-client.mts#validateWorkContext';
  const unknownSymbol = 'client/mail-client.mts#removedFunction';
  const subject = '工作回報的函式來源';
  const unmatchedComponent = '<legacy-component>';
  const unmatchedLabel = '未對應元件：' + unmatchedComponent;
  const item = projectItem({
    id: 42, subject, from: 'FixtureAgent', created_ts: new Date().toISOString(),
    body_md: JSON.stringify({
      kind: 'handoff', summary: '本機交接驗收',
      work_context: { symbols: [symbolId, unknownSymbol, symbolId], components: ['gateway', unmatchedComponent] },
    }),
  }, map);
  const unmatchedOnly = projectItem({ id: 43, subject: '舊元件回報', body_md: JSON.stringify({
    work_context: { components: [unmatchedComponent] },
  }) }, map);
  const untagged = projectItem({ id: 44, subject: '未填元件回報', body_md: '舊版交接原文' }, map);
  const snapshot = { items: [item, unmatchedOnly, untagged], issues: [], sources: {}, fetchedAt: item.createdAt };
  const server = createApp({
    map, groupId: 'fixture', origin: 'http://127.0.0.1', demo: true, pm: {},
    data: { snapshot: async () => snapshot, item: async (_, id) => id === item.id ? item : null },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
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
  await page.getByRole('article').getByText(unmatchedLabel, { exact: true }).waitFor();
  await openSource(page.getByRole('article'));
  await page.reload();
  await assertSource();

  const activity = page.getByRole('button', { name: '交接與紀錄' });
  await activity.click();
  const cards = page.locator('#activity-list');
  await cards.getByRole('button', { name: /舊元件回報.*1 個元件未對應/ }).waitFor();
  await cards.getByRole('button', { name: /未填元件回報.*尚未標註影響範圍/ }).waitFor();
  const mixedCard = cards.getByRole('button', { name: new RegExp(subject) });
  assert.ok((await mixedCard.innerText()).includes(map.nodes.find(node => node.id === 'gateway').name));
  await mixedCard.getByText('1 個元件未對應', { exact: false }).waitFor();
  await mixedCard.click();
  const detail = page.getByRole('complementary', { name: '工作詳情' });
  await detail.getByText(unmatchedLabel, { exact: true }).waitFor();
  assert.equal(await detail.getByText('尚未提供檔案路徑。').count(), 0);
  await openSource(detail);
  await activity.click();
  await detail.getByRole('heading', { name: subject }).waitFor();

  await detail.getByRole('button', { name: '在架構上查看影響範圍' }).click();
  await page.locator('#infinite-board .react-flow__node[data-id="gateway"]:not(.rf-work-dim)').waitFor();
  await page.locator('#infinite-board .react-flow__node[data-id="mail"].rf-work-dim').waitFor();
});
