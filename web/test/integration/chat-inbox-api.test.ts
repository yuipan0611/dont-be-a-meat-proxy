// 聊天收件匣 HTTP API：上傳 LINE 匯出 → bot 整理出的項目 → 貼上白板、撤銷、略過、救回、改內容。
// 跑真的 PostgreSQL（見 chat-db.ts）和真的 createApp 路由。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApp } from '../../src/server.mjs';
import { createTeamStore } from '../../src/teams/store.mjs';
import { createChatInboxStore } from '../../src/chat-inbox/store.ts';
import { chatDb, discordId, sha, skip } from './chat-db.ts';

const fixture = readFileSync(new URL('../../../fixtures/chat-inbox/line-export-synthetic.txt', import.meta.url), 'utf8');

test('chat inbox API end to end', { skip }, async t => {
  const db = await chatDb(t);
  const g = await db.team();
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const app = createApp({
    groupId: 'group-a', origin, accounts: {}, map: {}, data: {},
    teams: createTeamStore(db.web), chatInbox: createChatInboxStore(db.web),
  });
  server.on('request', app.listeners('request')[0] as never);
  const base = `/api/teams/${g.id}/chat-inbox`;
  const call = async (who: { raw: string } | null, path: string, init: RequestInit = {}) => {
    const response = await fetch(origin + base + path, {
      ...init, headers: { ...(who ? { cookie: 'pawprint_session=' + who.raw } : {}), origin, ...(init.headers ?? {}) },
    });
    return { status: response.status, body: await response.json() as any };
  };
  const json = (who: { raw: string }, path: string, value: unknown) =>
    call(who, path, { method: 'POST', body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });
  const upload = (who: { raw: string }, text: string, headers: Record<string, string> = {}) =>
    call(who, '/line-upload', { method: 'POST', body: text, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } });

  // Access rules.
  assert.equal((await call(null, '')).status, 401);
  assert.equal((await call(g.stranger, '')).status, 404);
  assert.equal((await call(g.member, '', { headers: { authorization: 'Bearer paw_x' } })).status, 401);
  assert.equal((await call(g.member, '/line-upload', { method: 'POST', body: fixture, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(g.member, '?status=nope')).status, 400);

  // LINE upload: parsed, masked, deduplicated.
  const first = await upload(g.member, fixture);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual([first.body.label, first.body.total, first.body.inserted, first.body.repeated], ['測試小組', 12, 12, false]);
  const again = await upload(g.lead, fixture);
  assert.deepEqual([again.body.inserted, again.body.repeated], [0, true]);
  const renamed = await upload(g.lead, fixture + '\n2026/12/02（三）\n09:00\t小貓A\t新訊息\n', { 'x-chat-label': encodeURIComponent('期末群') });
  assert.deepEqual([renamed.body.label, renamed.body.inserted], ['期末群', 13], 'a different label is a different source');
  assert.equal((await upload(g.member, 'not a line export')).status, 400);
  const stored = (await db.service.query('select body from public.chat_messages')).rows.map(r => r.body).join('\n');
  assert.ok(!stored.includes('hunter22') && stored.includes('[已遮蔽:secret]'));

  // The bot would classify; insert two items the way it does (one auto-posted on the board, one proposed).
  const source = first.body.sourceId;
  const message = (await db.service.query(`select id from public.chat_messages where source_id = $1 and body like '@All%'`, [source])).rows[0].id;
  const addItem = async (key: string, title: string) => {
    const id = (await db.service.query(`insert into public.chat_items (team_id, source_id, item_key, kind, title, owners, due_date, due_text, confidence)
      values ($1,$2,$3,'meeting',$4,'{小貓A}','2026-12-03','12/3',0.6) returning id`, [g.id, source, sha(key), title])).rows[0].id;
    await db.service.query('insert into public.chat_item_messages values ($1,$2)', [id, message]);
    return id as string;
  };
  const a = await addItem('a', '12/3 下午 2 點小組討論'), b = await addItem('b', '閒聊誤判');

  const inbox = await call(g.member, '');
  assert.deepEqual(inbox.body.items.map((i: any) => [i.title, i.dueDate, i.source.kind]).sort(),
    [['12/3 下午 2 點小組討論', '2026-12-03', 'line_upload'], ['閒聊誤判', '2026-12-03', 'line_upload']]);
  assert.deepEqual(inbox.body.sources.map((s: any) => [s.kind, s.label]).sort(), [['line_upload', '期末群'], ['line_upload', '測試小組']]);
  const page1 = await call(g.member, '?status=proposed&after=' + inbox.body.items[0].id);
  assert.deepEqual(page1.body.items.map((i: any) => i.id), [inbox.body.items[1].id], 'paging after an item');
  assert.equal((await call(g.member, '?after=yesterday')).status, 400);
  const original = await call(g.member, `/items/${a}/source`);
  assert.equal(original.body.messages.find((m: any) => m.linked).body.split('\n')[0], '@All 下次討論 12/3(四)下午2點');
  assert.equal((await call(g.stranger, `/items/${a}/source`)).status, 404);

  // Post → note on the board, by yui貓, deletable by anyone.
  const posted = await json(g.member, `/items/${a}/post`, {});
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
  assert.equal(posted.body.item.status, 'posted');
  assert.deepEqual([posted.body.item.decidedBy, typeof posted.body.item.decidedAt, posted.body.item.confidence, posted.body.item.messageCount,
    posted.body.item.origin, typeof posted.body.item.createdAt], ['小貓2', 'string', 0.6, 1, 'ai', 'string'], 'full item after a change');
  const board = async () => (await db.service.query(`select snapshot from pawprint_team.boards where team_id = $1`, [g.id])).rows[0].snapshot;
  let note = (await board()).items.find((i: any) => i.id === 'chat-' + a);
  assert.equal(note.type, 'note');
  assert.equal(note.ownerId, undefined);
  assert.match(note.text, /^【會議】12\/3 下午 2 點小組討論\n負責：小貓A\n期限：12\/3\n\n來自 LINE「測試小組」 · 11\/30$/);
  assert.deepEqual(note.tags, ['聊天收件匣', 'kind:meeting', 'source:LINE', 'owner:小貓A']);
  assert.equal((await json(g.lead, `/items/${a}/post`, {})).status, 409, 'posting twice');

  // Edit updates the note too.
  const edited = await json(g.lead, `/items/${a}/edit`, { kind: 'task', title: '準備 12/3 討論資料', detail: '帶筆電' });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  note = (await board()).items.find((i: any) => i.id === 'chat-' + a);
  assert.match(note.text, /^【任務】準備 12\/3 討論資料\n.*\n\n帶筆電\n/s);
  assert.equal((await json(g.lead, `/items/${a}/edit`, { kind: 'gossip', title: 'x' })).status, 400);

  // Undo takes it off the board and back to the inbox; it also works when someone already deleted the note.
  const undone = await json(g.member, `/items/${a}/unpost`, {});
  assert.equal(undone.body.item.status, 'proposed');
  assert.equal((await board()).items.some((i: any) => i.id === 'chat-' + a), false);
  await json(g.member, `/items/${a}/post`, {});
  const snap = await board();
  snap.items = snap.items.filter((i: any) => i.id !== 'chat-' + a);
  await db.service.query('update pawprint_team.boards set snapshot = $2 where team_id = $1', [g.id, JSON.stringify(snap)]);
  assert.equal((await json(g.member, `/items/${a}/unpost`, {})).status, 200);

  // Dismiss and restore.
  assert.equal((await json(g.member, `/items/${b}/dismiss`, {})).body.item.status, 'dismissed');
  assert.deepEqual((await call(g.member, '?status=dismissed')).body.items.map((i: any) => [i.id, i.decidedBy]), [[b, '小貓2']]);
  assert.equal((await json(g.member, `/items/${b}/restore`, {})).body.item.status, 'proposed');

  // Discord channels: owner only.
  const channel = discordId(1);
  await db.service.query('insert into public.team_discord_links (team_id, guild_id, channel_id) values ($1,$2,$3)', [g.id, discordId(2), channel]);
  assert.deepEqual((await call(g.member, '/discord')).body, { canManage: false, channels: [{ channelId: channel, enabled: false, label: null,
    url: `https://discord.com/channels/${discordId(2)}/${channel}` }] });
  assert.equal((await json(g.member, '/discord', { channelId: channel, enabled: true })).status, 403);
  assert.equal((await json(g.lead, '/discord', { channelId: discordId(3), enabled: true })).status, 404);
  assert.equal((await json(g.lead, '/discord', { channelId: channel, enabled: true })).status, 200);
  assert.equal((await call(g.lead, '/discord')).body.channels[0].enabled, true);

  // The inbox page: members only, and the board links to it.
  const page = async (who: { raw: string } | null, path: string) => {
    const r = await fetch(origin + `/teams/${g.id}` + path, { headers: who ? { cookie: 'pawprint_session=' + who.raw } : {}, redirect: 'manual' });
    return { status: r.status, text: await r.text() };
  };
  const inboxPage = await page(g.member, '/inbox');
  assert.equal(inboxPage.status, 200);
  assert.match(inboxPage.text, /id="pawprint-chat-inbox" data-team="[0-9a-f-]+"/);
  assert.notEqual((await page(g.stranger, '/inbox')).status, 200);
  assert.match((await page(g.member, '/board')).text, /href="\/teams\/[0-9a-f-]+\/inbox">聊天收件匣/);
  assert.match((await page(g.member, '/board?layout=canvas')).text, /data-inbox="1"/);

  // A big export is all or nothing: the second part hitting the hourly limit leaves nothing behind.
  const used = Number((await db.service.query('select count(*) from public.chat_uploads')).rows[0].count);
  await db.service.query(`insert into public.chat_uploads (source_id, file_sha256, total, inserted)
    select $1, encode(sha256(convert_to('fill' || n, 'utf8')), 'hex'), 0, 0 from generate_series(1, $2::int) n`, [source, 29 - used]);
  const big = '[LINE] 大群的聊天記錄\n\n2026/12/05（六）\n' +
    Array.from({ length: 5001 }, (_, i) => `10:${String(i % 60).padStart(2, '0')}\t小貓A\t第 ${i} 則`).join('\n') + '\n';
  const before = Number((await db.service.query('select count(*) from public.chat_messages')).rows[0].count);
  assert.equal((await upload(g.member, big)).status, 429);
  assert.equal(Number((await db.service.query('select count(*) from public.chat_messages')).rows[0].count), before);
  assert.equal(Number((await db.service.query('select count(*) from public.chat_uploads')).rows[0].count), 29);
});
