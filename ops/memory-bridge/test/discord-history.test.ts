import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDir } from '../../lifecycle/test/helpers.mts';
import {
  backfillChannels, buildDayDocuments, createDiscordHistoryClient, DiscordHistoryError,
  loadState, maskSensitive, renderContent,
} from '../discord-history.ts';

// Fixture snowflakes are built, not written out, so the publish scanner's ID rule stays quiet.
const snowflake = (lead, tail) => `${lead}${'0'.repeat(16)}${tail}`;
const GUILD = snowflake(1, 1);
const CHANNEL = snowflake(2, 2);
const OTHER_GUILD = snowflake(9, 9);
const channel = { id: CHANNEL, name: 'project-chat', guildId: GUILD };
let seq = BigInt(snowflake(3, 0));
const msg = (content, at, extra = {}) => ({
  id: String(seq++), type: 0, content, timestamp: at,
  author: { id: snowflake(4, 4), username: 'amy', global_name: 'Amy' }, mentions: [], attachments: [], ...extra,
});

test('masks secrets and labelled passwords but keeps emails, phone numbers, dates and versions', () => {
  const fakeKey = ['sk', 'abcdefghijklmnopqrstuvwxyz123456'].join('-');
  const email = ['amy', 'example.com'].join('@');
  const { text, masked } = maskSensitive(`key ${fakeKey} 密碼：hunter2 寄到 ${email} 或 0912-345-678 或 +886 2 2345 6789，2026-12-10 發 v1.2.3`);
  assert.ok(!text.includes(fakeKey));
  assert.ok(!text.includes('hunter2'));
  assert.match(text, /密碼：\[已遮蔽:secret\]/);
  assert.ok(text.includes(`寄到 ${email} 或 0912-345-678 或 +886 2 2345 6789，`), 'contacts stay as written');
  assert.match(text, /2026-12-10 發 v1\.2\.3/);
  assert.deepEqual(masked, ['labelled-secret', 'openai-sk']);
});

test('a PEM private key block is masked whole', () => {
  const pem = ['-----BEGIN', 'PRIVATE KEY-----\nMIIabc\ndef\n-----END', 'PRIVATE KEY-----'].join(' ');
  const { text } = maskSensitive(`看這個 ${pem} 好了`);
  assert.equal(text, '看這個 [已遮蔽:private-key-pem] 好了');
});

test('mentions become names, never raw Discord ids', () => {
  const ben = snowflake(5, 5);
  const m = msg(`問 <@${ben}> 和 <@&6> 在 <#7> <:paw:8>`, '2026-12-01T01:00:00Z', {
    mentions: [{ id: ben, username: 'ben', member: { nick: '小班' } }],
    attachments: [{}],
  });
  assert.equal(renderContent(m), '問 @小班 和 @某個身分組 在 #某個頻道 :paw: [附件 1 個]');
});

test('one dated document per Taipei day, bots and system messages left out', () => {
  const docs = buildDayDocuments(channel, [
    msg('晚一點', '2026-12-01T16:30:00Z'), // 12-02 00:30 Taipei
    msg('資料格式用 JSON Lines', '2026-12-01T02:05:00Z'),
    msg('我是通知', '2026-12-01T03:00:00Z', { author: { id: '9', username: 'yui貓', bot: true } }),
    msg('', '2026-12-01T03:10:00Z', { type: 7 }),
  ]);
  assert.deepEqual(docs.map((d) => d.document_id), [`discord-${CHANNEL}-2026-12-01`, `discord-${CHANNEL}-2026-12-02`]);
  assert.match(docs[0].content, /^Discord 頻道 #project-chat 的聊天紀錄，2026-12-01（台北時間），共 1 則。/);
  assert.match(docs[0].content, /\[10:05\] Amy：資料格式用 JSON Lines/);
  assert.ok(!docs[0].content.includes('我是通知'));
  assert.equal(docs[0].metadata.channel_id, CHANNEL);
  assert.equal(docs[0].context, 'discord-history');
});

function fakeDiscord(pages, { channelInfo = { id: CHANNEL, name: 'project-chat', guild_id: GUILD }, intentFlags = 1 << 19 } = {}) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.endsWith('/applications/@me')) return new Response(JSON.stringify({ flags: intentFlags }), { status: 200 });
    if (/\/messages\?/.test(url)) {
      const after = BigInt(new URL(url).searchParams.get('after'));
      const page = pages.find((p) => BigInt(p.after) === after)?.messages ?? [];
      return new Response(JSON.stringify([...page].reverse()), { status: 200 }); // Discord sends newest first
    }
    return new Response(JSON.stringify(channelInfo), { status: 200 });
  };
  return { client: createDiscordHistoryClient({ token: 'fixture', fetchFn, api: 'https://discord.test', wait: async () => {} }), calls };
}

test('pages through history oldest-first after a snowflake', async () => {
  const first = Array.from({ length: 100 }, (_, i) => msg(`m${i}`, '2026-12-01T01:00:00Z'));
  const second = [msg('last', '2026-12-01T02:00:00Z')];
  const { client, calls } = fakeDiscord([{ after: '0', messages: first }, { after: first[99].id, messages: second }]);
  const all = await client.messagesAfter(CHANNEL);
  assert.equal(all.length, 101);
  assert.equal(all[0].content, 'm0');
  assert.equal(all[100].content, 'last');
  assert.equal(calls.length, 2);
});

test('a 429 waits retry_after and tries again', async () => {
  let n = 0;
  const waits = [];
  const fetchFn = async () => (n++ === 0
    ? new Response(JSON.stringify({ retry_after: 0.5 }), { status: 429 })
    : new Response(JSON.stringify({ id: CHANNEL, name: 'c', guild_id: GUILD }), { status: 200 }));
  const client = createDiscordHistoryClient({ token: 't', fetchFn, api: 'https://discord.test', wait: async (ms) => waits.push(ms) });
  assert.equal((await client.channel(CHANNEL)).guildId, GUILD);
  assert.deepEqual(waits, [600]);
});

test('backfill retains changed days only, and a re-run retains nothing new', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  const messages = [msg('決定用 Postgres', '2026-12-01T01:00:00Z'), msg('分工：Amy 做前端', '2026-12-02T01:00:00Z')];
  const retained = [];
  const deps = (m) => ({
    discord: fakeDiscord([{ after: '0', messages: m }]).client,
    hindsight: { retain: async (bank, item) => { retained.push({ bank, id: item.document_id }); } },
    bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {},
  });
  const [r1] = await backfillChannels([CHANNEL], deps(messages));
  assert.equal(r1.retained, 2);
  assert.deepEqual(retained.map((r) => r.bank), ['group-a', 'group-a']);
  const [r2] = await backfillChannels([CHANNEL], deps(messages));
  assert.equal(r2.retained, 0);
  assert.equal(r2.unchanged, 2);
  // A new message on day two changes only that day's document.
  const [r3] = await backfillChannels([CHANNEL], deps([...messages, msg('補充', '2026-12-02T05:00:00Z')]));
  assert.equal(r3.retained, 1);
  assert.equal(retained.at(-1).id, `discord-${CHANNEL}-2026-12-02`);
  assert.equal(Object.keys((await loadState(dir)).channels[CHANNEL].days).length, 2);
});

test('a channel from another guild is refused before anything is written', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  const { client } = fakeDiscord([], { channelInfo: { id: CHANNEL, name: 'x', guild_id: OTHER_GUILD } });
  await assert.rejects(
    backfillChannels([CHANNEL], { discord: client, hindsight: { retain: async () => assert.fail('no retain') }, bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {} }),
    (e) => e instanceof DiscordHistoryError && e.code === 'DISCORD_CHANNEL_OUTSIDE_GUILD',
  );
});

test('empty content everywhere means the Message Content intent is off', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  const blank = Array.from({ length: 6 }, () => msg('', '2026-12-01T01:00:00Z'));
  const { client } = fakeDiscord([{ after: '0', messages: blank }]);
  await assert.rejects(
    backfillChannels([CHANNEL], { discord: client, hindsight: { retain: async () => assert.fail('no retain') }, bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {} }),
    (e: any) => e.code === 'DISCORD_MESSAGE_CONTENT_INTENT_OFF',
  );
});

test('dry run counts days without writing Hindsight or state', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  const { client } = fakeDiscord([{ after: '0', messages: [msg('hi', '2026-12-01T01:00:00Z')] }]);
  const [r] = await backfillChannels([CHANNEL], { discord: client, hindsight: { retain: async () => assert.fail('no retain') }, bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {}, dryRun: true });
  assert.equal(r.retained, 1);
  assert.deepEqual((await loadState(dir)).channels, {});
});

test('a day whose messages were all deleted is replaced once, not left behind', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  const keep = msg('留著', '2026-12-01T01:00:00Z');
  const gone = msg('之後會刪掉', '2026-12-02T01:00:00Z');
  const retained = [];
  const deps = (m) => ({
    discord: fakeDiscord([{ after: '0', messages: m }]).client,
    hindsight: { retain: async (_bank, item) => { retained.push(item); } },
    bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {},
  });
  await backfillChannels([CHANNEL], deps([keep, gone]));
  const [r] = await backfillChannels([CHANNEL], deps([keep]));
  assert.equal(r.emptied, 1);
  const last = retained.at(-1);
  assert.equal(last.document_id, `discord-${CHANNEL}-2026-12-02`);
  assert.equal(last.metadata.message_count, '0');
  assert.match(last.content, /已經全部刪除/);
  const [again] = await backfillChannels([CHANNEL], deps([keep]));
  assert.equal(again.emptied, 0);
  assert.equal(retained.length, 3);
});

test('a writer that lost the lock during a retain does not save state', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  class LockLost extends Error {}
  let held = true;
  const { client } = fakeDiscord([{ after: '0', messages: [msg('a', '2026-12-01T01:00:00Z'), msg('b', '2026-12-02T01:00:00Z')] }]);
  await assert.rejects(backfillChannels([CHANNEL], {
    discord: client, bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {},
    hindsight: { retain: async () => { held = false; } }, // another writer takes over while this retain runs
    renewLock: async () => { if (!held) throw new LockLost('lost'); },
  }), LockLost);
  assert.deepEqual((await loadState(dir)).channels, {});
});

test('the lease is renewed on a heartbeat while a slow retain runs', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  let renewals = 0;
  const { client } = fakeDiscord([{ after: '0', messages: [msg('a', '2026-12-01T01:00:00Z')] }]);
  await backfillChannels([CHANNEL], {
    discord: client, bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {}, heartbeatMs: 5,
    hindsight: { retain: () => new Promise((r) => setTimeout(r, 60)) },
    renewLock: async () => { renewals++; },
  });
  assert.ok(renewals >= 5, `renewals=${renewals}`);
});

test('quoted credential fields are masked whole, spaces included', () => {
  for (const input of ['{"password": "hunter2"}', 'password="correct horse battery staple"', "'api_key': 'a b c'", '密碼：「開 門 吧」']) {
    const { text, masked } = maskSensitive(input);
    for (const word of ['hunter2', 'horse', 'battery', 'staple', 'a b c', '開 門 吧']) assert.ok(!text.includes(word), `${input} -> ${text}`);
    assert.ok(masked.includes('labelled-secret'), input);
  }
  assert.equal(maskSensitive('{"password": "x y", "user": "amy"}').text, '{"password": [已遮蔽:secret], "user": "amy"}');
});

test('URL tokens, Discord webhooks, Taiwan IDs and card numbers are masked; ordinary numbers are not', () => {
  const hook = `https://discord.com/api/webhooks/${'1'.repeat(18)}/abcDEF_123-xyz`;
  const id = ['A', '123456789'].join('');
  const card = ['4111', '1111', '1111', '1111'].join(' ');
  const { text, masked } = maskSensitive(`看 https://x.test/cb?code=abc123&state=ok 和 ${hook}，身分證 ${id}，卡號 ${card}，訂單 1234567890123`);
  assert.ok(!text.includes('abc123') && text.includes('state=ok'));
  assert.ok(!text.includes('abcDEF_123'));
  assert.ok(!text.includes(id));
  assert.ok(!text.includes('4111'));
  assert.ok(text.includes('1234567890123'), 'non-Luhn number stays');
  assert.deepEqual(masked, ['card', 'discord-webhook', 'tw-id', 'url-secret']);
});

test('a quoted password that starts with a token shape is masked whole', () => {
  const token = ['sk', 'abcdefghijklmnopqrstuvwxyz123456'].join('-');
  const { text } = maskSensitive(`password="${token} horse battery staple"`);
  assert.equal(text, 'password=[已遮蔽:secret]');
});

test('the application must have the Message Content intent, even if some messages are readable', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  const { client } = fakeDiscord([{ after: '0', messages: [msg('@yui貓 這則因為提到 bot 看得到', '2026-12-01T01:00:00Z')] }], { intentFlags: 0 });
  await assert.rejects(
    backfillChannels([CHANNEL], { discord: client, hindsight: { retain: async () => assert.fail('no retain') }, bank: 'group-a', guildId: GUILD, dataDir: dir, log: () => {} }),
    (e: any) => e.code === 'DISCORD_MESSAGE_CONTENT_INTENT_OFF',
  );
  const limited = fakeDiscord([{ after: '0', messages: [msg('hi', '2026-12-01T01:00:00Z')] }], { intentFlags: 1 << 18 }).client;
  assert.equal(await limited.hasMessageContentIntent(), true);
});

test('an empty history (lost Read Message History) never marks indexed days as deleted', async (t) => {
  const { dir, cleanup } = await tempDir('discord-backfill-');
  t.after(cleanup);
  const retained = [];
  const logs = [];
  const deps = (m) => ({
    discord: fakeDiscord([{ after: '0', messages: m }]).client,
    hindsight: { retain: async (_b, item) => { retained.push(item.document_id); } },
    bank: 'group-a', guildId: GUILD, dataDir: dir, log: (o) => logs.push(o),
  });
  await backfillChannels([CHANNEL], deps([msg('a', '2026-12-01T01:00:00Z')]));
  const [r] = await backfillChannels([CHANNEL], deps([]));
  assert.equal(r.emptied, 0);
  assert.equal(retained.length, 1);
  assert.ok(logs.some((l) => l.ev === 'discord_history_empty'));
});
