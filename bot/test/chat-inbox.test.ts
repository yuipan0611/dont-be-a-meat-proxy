import assert from 'node:assert/strict';
import test from 'node:test';
import { prefilter } from '../src/chat-inbox/prefilter.ts';
import { buildRequest, forModel, itemKey, parseItems, resolveMonthDay, type BatchMessage } from '../src/chat-inbox/classify.ts';
import { createChatWorker, DEFAULT_CHAT_WORKER, packBatch, taipeiDayStart } from '../src/chat-inbox/worker.ts';
import type { ChatStore, PendingMessage } from '../src/chat-inbox/store-chat.ts';

const msg = (id: number, body: string, extra: Partial<PendingMessage> = {}): PendingMessage => ({
  id, externalKey: 'k' + id, sentAt: new Date(Date.UTC(2026, 10, 30, 6, id)), speaker: '小貓A', body, kind: 'text', ...extra,
});

test('prefilter drops system, media and small talk, keeps anything that might be project work', () => {
  const p = (body: string, extra: Partial<PendingMessage> = {}) => prefilter({ ...msg(1, body), ...extra });
  assert.equal(p('小貓A已新增小貓B至群組', { speaker: '', kind: 'system' }), 'drop:system');
  assert.equal(p('[貼圖]', { kind: 'media' }), 'drop:media');
  assert.equal(p('[照片]'), 'drop:media');
  for (const s of ['好的', '收到！', '哈哈哈哈', '笑死', '謝謝～', '晚安🌙', '加了']) assert.equal(p(s), 'drop:smalltalk', s);
  assert.match(p('+1'), /^drop:/);
  assert.equal(p('嗯ok'), 'drop:short');
  for (const s of ['@小貓B 麻煩看一下', '12/3 前交', '14:00 開會', '我們決定用 Vue 3', '這個 API 要怎麼串？', 'https://example.test/doc', '我推上去了，前端首頁完成'])
    assert.equal(p(s), 'keep', s);
  assert.equal(p('今天天氣真的很好欸大家'), 'keep', 'unknown chatter is left for the model');
});

test('month/day deadlines resolve relative to the message date, across the year boundary', () => {
  const nov = new Date('2026-11-30T06:00:00Z'), dec = new Date('2026-12-28T06:00:00Z');
  assert.equal(resolveMonthDay('12/3 前', nov), '2026-12-03');
  assert.equal(resolveMonthDay('1/5', dec), '2027-01-05');
  assert.equal(resolveMonthDay('12月9日', nov), '2026-12-09');
  assert.equal(resolveMonthDay('2/30', nov), null);
  assert.equal(resolveMonthDay('週五前', nov), null);
  // A written year wins over the nearest-date guess.
  assert.equal(resolveMonthDay('2027/12/3', nov), '2027-12-03');
  assert.equal(resolveMonthDay('2027年1月5日', nov), '2027-01-05');
  assert.equal(resolveMonthDay('2026/2/30', nov), null);
  // Taipei date, not UTC: 23:30 UTC on 11/30 is already 12/1 in Taipei.
  assert.equal(resolveMonthDay('12/1', new Date('2026-11-30T23:30:00Z')), '2026-12-01');
});

test('model input hides emails and phone numbers and keeps short ids', () => {
  assert.equal(forModel(`寄到 ${['cat', 'example.test'].join('@')} 或打 0912-345-678`), '寄到 [email] 或打 [電話]');
  const req = buildRequest({
    model: 'hub-llm', messages: [msg(1, '@小貓B 12/3 前交爬蟲')], context: [msg(0, '前文')], members: ['小貓A', '小貓B'],
    sourceLabel: '期末群', sourceKind: 'line_upload', now: new Date('2026-12-10T12:00:00Z'),
  });
  const payload = JSON.parse(req.messages[0].content);
  assert.deepEqual([payload.today, payload.source, payload.messages[0].id, payload.context[0].id, payload.messages[0].at],
    ['2026-12-10', { kind: 'LINE', label: '期末群' }, 'm1', 'c1', '2026-11-30 14:01']);
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal((req.output_config.format as any).strict, undefined, 'the gateway refuses strict schemas');
});

test('parseItems validates, splits by reference, recomputes dates, drops low confidence', () => {
  const batch: BatchMessage[] = [msg(1, '@小貓B 12/3 前交爬蟲，@小貓C 做簡報'), msg(2, '好')];
  const out = parseItems(JSON.stringify({ items: [
    { kind: 'task', title: '交爬蟲', detail: '', owners: ['@小貓B'], due_text: '12/3', due_date: '2025-01-01', meeting_at: null, message_ids: ['m1'], confidence: 0.9 },
    { kind: 'task', title: '做簡報', detail: '', owners: ['小貓C', 'All'], due_text: null, due_date: null, meeting_at: null, message_ids: ['m1'], confidence: 0.8 },
    { kind: 'progress', title: '回覆好', detail: '', owners: [], due_text: null, due_date: null, meeting_at: null, message_ids: ['m2'], confidence: 0.1 },
  ] }), batch, 'src-1');
  assert.ok(out);
  assert.deepEqual(out.map(i => [i.title, i.owners, i.dueDate, i.messageIds]), [
    ['交爬蟲', ['小貓B'], '2026-12-03', [1]], ['做簡報', ['小貓C'], null, [1]],
  ]);
  assert.equal(out[0].itemKey, itemKey('src-1', ['k1'], 'task', '交爬蟲'));
  // Made-up references, context ids and garbage make the whole answer unusable when they dominate.
  assert.equal(parseItems('not json', batch, 's'), null);
  assert.equal(parseItems(JSON.stringify({ items: [{ kind: 'task', title: 'x', message_ids: ['m9'], confidence: 1 },
    { kind: 'gossip', title: 'y', message_ids: ['m1'], confidence: 1 }] }), batch, 's'), null);
  assert.deepEqual(parseItems('{"items":[]}', batch, 's'), []);
  // A far-off model date is ignored unless the text says M/D.
  const far = parseItems(JSON.stringify({ items: [{ kind: 'task', title: 'x', detail: '', owners: [], due_text: '下週', due_date: '2030-01-01',
    meeting_at: '2026-12-03T14:00', message_ids: ['m1'], confidence: 0.5 }] }), batch, 's');
  assert.deepEqual([far?.[0].dueDate, far?.[0].meetingAt], [null, '2026-12-03T14:00']);
  // Impossible calendar dates from the model never reach the board.
  const bad = parseItems(JSON.stringify({ items: [{ kind: 'meeting', title: 'x', detail: '', owners: [], due_text: null, due_date: '2026-11-31',
    meeting_at: '2026-11-31T10:00', message_ids: ['m1'], confidence: 0.9 }] }), batch, 's');
  assert.deepEqual([bad?.[0].dueDate, bad?.[0].meetingAt], [null, null]);
});

test('packBatch keeps a continuous slice up to the character budget', () => {
  const messages = [msg(1, '[貼圖]', { kind: 'media' }), msg(2, '決定用 Vue 3'), msg(3, '好'), msg(4, 'x'.repeat(200) + '討論'), msg(5, '好的')];
  const { kept, dropped } = packBatch(messages, 150);
  assert.deepEqual(kept.map(m => m.id), [2]);
  assert.deepEqual(dropped, [{ id: 1, reason: 'drop:media' }, { id: 3, reason: 'drop:smalltalk' }]);
  assert.deepEqual(packBatch(messages, 10_000).kept.map(m => m.id), [2, 4]);
});

test('taipeiDayStart', () => {
  assert.equal(taipeiDayStart(new Date('2026-12-10T15:59:00Z')).toISOString(), '2026-12-09T16:00:00.000Z');
  assert.equal(taipeiDayStart(new Date('2026-12-10T16:00:00Z')).toISOString(), '2026-12-10T16:00:00.000Z');
});

function fakeStore(pending: PendingMessage[]) {
  const calls: string[] = [];
  let requests = 0;
  const store: ChatStore & { calls: string[] } = {
    calls,
    readySource: async () => pending.length ? { id: 'src', teamId: 'team', kind: 'line_upload', label: '期末群' } : null,
    pending: async () => pending,
    context: async () => [],
    memberNames: async () => ['小貓A'],
    requestsSince: async () => requests,
    beginBatch: async (_s, _t, kept, dropped) => { calls.push(`begin ${kept} | ${dropped.map(d => d.id)}`); return 7; },
    finishBatch: async ({ items, llmRequests }) => {
      requests += llmRequests; pending = [];
      calls.push(`finish ${items.map(i => i.title)}`);
      return { inserted: items.length, posted: items.filter(i => i.confidence >= 0.7).length, duplicates: 0 };
    },
    failBatch: async ({ code, llmRequests }) => { requests += llmRequests; calls.push('fail ' + code); },
    recoverStale: async () => 0,
  };
  return store;
}

test('worker: one batch per tick, spacing, daily cap and failures', async () => {
  let clock = new Date('2026-12-10T04:00:00Z');
  const answer = { items: [{ kind: 'decision', title: '前端用 Vue 3', detail: '', owners: [], due_text: null, due_date: null, meeting_at: null, message_ids: ['m1'], confidence: 0.9 }] };
  const llm = { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(answer) }] }) };
  const budget = { guarded: (_g: string, _p: unknown, call: () => Promise<any>) => call() };
  const store = fakeStore([msg(1, '決定用 Vue 3'), msg(2, '好')]);
  const cfg = { ...DEFAULT_CHAT_WORKER, model: 'hub-llm', groupId: 'g', dailyRequests: 1 };
  const worker = createChatWorker({ store, llm, budget, cfg, log: () => {}, now: () => clock });
  assert.deepEqual(await worker.tick(), { chat: 'done', inserted: 1, posted: 1, duplicates: 0 });
  assert.deepEqual(store.calls, ['begin 1 | 2', 'finish 前端用 Vue 3']);
  assert.deepEqual(await worker.tick(), { chat: 'wait' });
  clock = new Date(clock.getTime() + 61_000);
  assert.deepEqual(await worker.tick(), { chat: 'idle' });

  const failing = fakeStore([msg(1, '決定用 Vue 3')]);
  const bad = createChatWorker({ store: failing, llm: { create: async () => ({ content: [{ type: 'text', text: '{oops' }] }) },
    budget, cfg, log: () => {}, now: () => clock });
  assert.deepEqual(await bad.tick(), { chat: 'failed', error: 'INVALID_OUTPUT' });
  const capped = createChatWorker({ store: failing, llm, budget, cfg, log: () => {}, now: () => new Date(clock.getTime() + 120_000) });
  assert.deepEqual(await capped.tick(), { chat: 'daily_cap', used: 1 });

  const quiet = fakeStore([msg(1, '[貼圖]', { kind: 'media' })]);
  const noLlm = createChatWorker({ store: quiet, llm: { create: async () => assert.fail('no call for dropped-only batches') }, budget, cfg, log: () => {} });
  assert.deepEqual(await noLlm.tick(), { chat: 'dropped_only', dropped: 1 });

  // A database error while preparing the request still releases the batch, and costs no request.
  const broken = fakeStore([msg(1, '決定用 Vue 3')]);
  broken.context = async () => { throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }); };
  let spent = -1;
  const inner = broken.failBatch;
  broken.failBatch = async a => { spent = a.llmRequests; return inner(a); };
  const prep = createChatWorker({ store: broken, llm: { create: async () => assert.fail('no call') }, budget, cfg, log: () => {} });
  assert.deepEqual(await prep.tick(), { chat: 'failed', error: 'ECONNRESET' });
  assert.equal(spent, 0);
  assert.deepEqual(broken.calls, ['begin 1 | ', 'fail ECONNRESET']);

  // The shared gateway allowance ran out: wait for Taipei midnight, keep the retry count, pause the worker.
  const shared = fakeStore([msg(1, '決定用 Vue 3')]);
  let failed: any;
  const innerFail = shared.failBatch;
  shared.failBatch = async a => { failed = a; return innerFail(a); };
  let qclock = new Date('2026-12-10T04:00:00Z');
  const quotaBudget = { guarded: async () => { throw Object.assign(new Error('E-QUOTA'), { code: 'E-QUOTA' }); } };
  const q = createChatWorker({ store: shared, llm, budget: quotaBudget, cfg, log: () => {}, now: () => qclock });
  assert.deepEqual(await q.tick(), { chat: 'failed', error: 'E-QUOTA' });
  assert.deepEqual([failed.countAttempt, failed.llmRequests, failed.retryAfter.toISOString()], [false, 0, '2026-12-10T16:00:00.000Z']);
  qclock = new Date('2026-12-10T10:00:00Z');
  assert.deepEqual(await q.tick(), { chat: 'quota_wait' });
  qclock = new Date('2026-12-10T16:00:01Z');
  assert.notDeepEqual(await q.tick(), { chat: 'quota_wait' });
});

test('long messages go to the model whole', () => {
  const long = '前言'.repeat(1000) + '最後決定：週五交';
  assert.equal(forModel(long), long);
});
