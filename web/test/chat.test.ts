import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const groupId = 'group-a';
const me = { group_id: groupId, member_id: 'member-yui', display_name: 'YUI' };
const eventId = 'd4567a01-1020-4030-8050-123456789012';
const hash = memberId => createHash('sha256').update(JSON.stringify([groupId, memberId])).digest('hex');
const device = (agent, member_id, display_name, platform) => ({ agent, member_id, display_name, platform });
const at = second => new Date(Date.UTC(2026, 10, 18, 7, 0, second)).toISOString();
const item = (id, author, to, extra = {}) => ({ id: String(id), author, to, createdAt: at(id), text: '訊息 ' + id,
  kind: 'handoff', topic: 'handoff', chatSender: null, ...extra });
const root = item(6, 'HubBot', ['PinkRose'], { kind: 'help', chatSender: hash(me.member_id), threadId: eventId });
const history = [
  item(12, 'PinkRose', ['HubBot'], { threadId: 'not-my-thread' }),
  item(11, 'PinkRose', ['BlueLake']),
  item(10, 'RedStone', ['BlueLake']),
  item(9, 'HubClock', ['BlueLake']),
  item(8, 'PinkRose', ['HubBot'], { threadId: eventId }),
  item(7, 'HubBot', ['PinkRose'], { chatSender: hash('member-ann') }),
  root,
  item(5, 'BlueLake', ['RedStone']),
  item(4, 'BlueLake', ['PinkRose']),
  item(3, 'PinkRose', ['RedStone'], { kind: 'task' }),
  item(2, 'BlueLake', ['HubClock'], { cc: ['RedStone'] }),
  item(1, 'PinkRose', ['WhiteCloud']),
];

async function fixture({ pages = [history.slice(0, 4), history.slice(4)], receiptRows = {}, writerError,
  savedReceipt = { messageId: 95, createdTs: at(95) } }: {
  pages?: typeof history[], receiptRows?: Record<string, object[]>, writerError?: Error,
  savedReceipt?: { messageId?: number, createdTs: string },
} = {}) {
  const { createChat } = await import('../src/chat/service.ts');
  const devices = [device('BlueLake', me.member_id, 'YUI', 'macos'), device('RedStone', me.member_id, 'YUI', 'windows'),
    device('PinkRose', 'member-ann', 'Ann', 'macos'), device('WhiteCloud', 'member-ann', 'Ann', 'linux'),
    ...['HubBot', 'HubGuide', 'MemoryBridge', 'HubClock'].map(agent => device(agent, 'system', '系統', 'linux'))];
  const saved = new Map();
  const requestedReceipts = [];
  const chat = createChat({ groupId, pool: { async query(_sql, args) {
    assert.deepEqual(args, [groupId]);
    return { rows: devices };
  } }, data: {
    async *chatPages(group) { assert.equal(group, groupId); yield* pages; },
    async chatRoot(group, threadId, sender) {
      assert.equal(group, groupId);
      assert.equal(sender, 'HubBot');
      return threadId === eventId ? root : undefined;
    },
    async receipts(ids) {
      requestedReceipts.push(...ids);
      return new Map(ids.map(id => [id, { recipients: receiptRows[id] ?? [] }]));
    },
    invalidateChat() {},
  }, writer: { agentName: 'HubBot', async sendItem(item) {
    if (writerError) throw writerError;
    if (!saved.has(item.clientEventId)) saved.set(item.clientEventId, item);
    return savedReceipt;
  } } });
  return { chat, saved, requestedReceipts };
}

test('list uses direct exchanges, orders latest first and offers uncontacted member devices', async () => {
  const { chat } = await fixture();
  const { me: profile, conversations } = await chat.conversations(me);
  assert.deepEqual(conversations.map(c => c.peer), ['PinkRose', 'RedStone', 'BlueLake', 'WhiteCloud']);
  assert.equal(profile.name, 'YUI');
  assert.equal(conversations[0].name, 'Ann 的 Mac');
  assert.equal(conversations[0].lastText, '訊息 11');
  assert.equal(conversations[0].lastMine, false);
  assert.equal(conversations[1].name, '我的 Windows');
  assert.equal(conversations[1].latestId, '10');
  assert.equal(conversations[3].lastText, null);
  assert.equal(conversations[3].lastAt, null);
  assert.equal(conversations[0].cat, conversations[3].cat);
  assert.equal(conversations[1].cat, profile.cat);
  const anotherSession = await fixture();
  assert.equal((await anotherSession.chat.conversations(me)).me.cat, profile.cat);
});

test('thread distinguishes both directions on own devices and hides unrelated mail', async () => {
  const { chat, requestedReceipts } = await fixture();
  const windows = await chat.thread(me, 'RedStone');
  assert.deepEqual(windows.messages.map(m => [m.id, m.mine, m.authorName]), [
    ['5', true, '我的 Mac'], ['10', false, '我的 Windows'],
  ]);
  const ann = await chat.thread(me, 'PinkRose');
  assert.deepEqual(ann.messages.map(m => [m.id, m.mine, m.kind]), [
    ['3', false, 'task'], ['4', true, 'handoff'], ['6', true, 'chat'], ['8', false, 'handoff'], ['11', false, 'handoff'],
  ]);
  assert.deepEqual(requestedReceipts, ['5', '4', '6']);
  assert.equal(ann.messages.find(m => m.id === '6').authorName, 'YUI');
  assert.equal(ann.messages.find(m => m.id === '6').cat, windows.peer.cat);
});

test('chat receipts count only direct acknowledgments and use the Mail timestamp', async () => {
  const { chat } = await fixture({ receiptRows: {
    4: [{ recipient: 'NavyOrchid', kind: 'cc', acknowledged: true, acknowledged_at: at(20) }],
    6: [{ recipient: 'HubClock', kind: 'cc', acknowledged: true, acknowledged_at: at(15) },
      { recipient: 'PinkRose', kind: 'to', acknowledged: true, acknowledged_at: at(22) }],
  } });
  const { messages } = await chat.thread(me, 'PinkRose');
  assert.deepEqual(messages.map(m => [m.id, m.status, m.readAt]), [
    ['3', null, null], ['4', 'delivered', null], ['6', 'read', at(22)], ['8', null, null], ['11', null, null],
  ]);
});

test('a read receipt from another direct recipient does not mark this conversation read', async () => {
  const { chat } = await fixture({ receiptRows: {
    6: [{ recipient: 'PinkRose', kind: 'to', acknowledged: false, acknowledged_at: null },
      { recipient: 'RedStone', kind: 'to', acknowledged: true, acknowledged_at: at(30) }],
  } });
  const { messages } = await chat.thread(me, 'PinkRose');
  assert.deepEqual(messages.find(m => m.id === '6').status, 'delivered');
  const list = await chat.conversations(me);
  assert.equal(list.conversations.find(c => c.peer === 'PinkRose').lastStatus === 'read', false);
});

test('thread selects the newest 100 matching messages across search pages', async () => {
  const rows = Array.from({ length: 105 }, (_, i) => item(105 - i, 'PinkRose', ['BlueLake']));
  const other = Array.from({ length: 100 }, (_, i) => item(205 - i, 'PinkRose', ['WhiteCloud']));
  const { chat } = await fixture({ pages: [other, rows.slice(0, 100), rows.slice(100)] });
  const { messages } = await chat.thread(me, 'PinkRose');
  assert.equal(messages.length, 100);
  assert.equal(messages[0].id, '6');
  assert.equal(messages.at(-1).id, '105');
});

const form = (extra = {}) => new URLSearchParams({ peer: 'RedStone', text: '你好', client_id: eventId, ...extra });

test('send returns a saved chat message and reuses the original UUID and envelope verbatim', async () => {
  const { chat, saved } = await fixture();
  const text = '  ' + '😀'.repeat(121) + '\n尾行  ';
  const [first, replay] = await Promise.all([chat.send(me, form({ text })), chat.send(me, form({ text }))]);
  assert.deepEqual(first, replay);
  assert.deepEqual(first.message, { id: '95', at: at(95), mine: true, authorName: 'YUI',
    cat: (await chat.conversations(me)).me.cat, kind: 'chat', text, status: 'delivered', readAt: null });
  assert.equal(saved.size, 1);
  assert.deepEqual(saved.get(eventId), { kind: 'help', intent: 'question', to: ['RedStone'], clientEventId: eventId,
    sourceSession: 'web-chat:' + hash(me.member_id), subject: '💬 YUI：' + [...text].slice(0, 30).join(''),
    summary: 'YUI 從 nekonode 聊天傳來：' + [...text].slice(0, 120).join(''), text });
});

for (const [overrides, status, code] of [
  [{ text: '  \n' }, 400, 'empty'],
  [{ text: '😀'.repeat(2001) }, 400, 'too_long'],
  [{ text: '-----BEGIN PRIVATE KEY-----' }, 400, 'secret'],
  [{ peer: 'OutsideGroup' }, 404, 'unknown_peer'],
  [{ peer: 'HubBot' }, 404, 'unknown_peer'],
  [{ client_id: 'missing-uuid' }, 400, 'invalid_client_id'],
]) {
  test('chat send rejects ' + code, async () => {
    const { chat, saved } = await fixture();
    await assert.rejects(chat.send(me, form(overrides)), { status, code });
    assert.equal(saved.size, 0);
  });
}

test('chat does not claim delivery when Mail fails or omits a message ID', async () => {
  const { chat } = await fixture({ writerError: new Error('Mail unavailable') });
  await assert.rejects(chat.send(me, form()), { status: 503, code: 'retryable' });
  const incomplete = await fixture({ savedReceipt: { createdTs: at(95) } });
  await assert.rejects(incomplete.chat.send(me, form()), { status: 503, code: 'retryable' });
});

test('a secret flagged by the ingress validator returns a non-retryable error', async () => {
  const writerError = Object.assign(new Error('validator rejected message'), {
    reason: 'rpc_error', details: { code: -32007, data: { categories: ['test-key'] } },
  });
  const { chat } = await fixture({ writerError });
  await assert.rejects(chat.send(me, form()), { status: 400, code: 'secret' });
});

test('a different group cannot read a conversation or send with a member session', async () => {
  const { chat } = await fixture();
  const other = { ...me, group_id: 'group-b' };
  await assert.rejects(chat.conversations(other), { status: 403 });
  await assert.rejects(chat.thread(other, 'RedStone'), { status: 403 });
  await assert.rejects(chat.send(other, form()), { status: 403 });
  await assert.rejects(chat.thread(me, 'OtherGroup'), { status: 404 });
});
