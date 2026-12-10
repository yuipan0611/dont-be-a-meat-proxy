// 聊天收件匣 bot 端的資料存取，跑真的 PostgreSQL。
// CHAT_INBOX_TEST_PG_URL=postgres://postgres@localhost/postgres?host=/tmp/pgc&port=55433（可建庫的管理者連線）；沒設就略過。
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { createPgChatStore } from '../../src/chat-inbox/store-chat.ts';
import { createChatWorker, DEFAULT_CHAT_WORKER } from '../../src/chat-inbox/worker.ts';

const url = process.env.CHAT_INBOX_TEST_PG_URL;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const migrations = ['20261209000000_pawprint_teams', '20261209000100_pawprint_database_connect', '20261210000100_team_discord_links',
  '20261210000500_pawprint_linked_identities', '20261211000000_chat_inbox'];

const snowflake = (n: number) => '7' + '0'.repeat(17) + String(n);

test('bot chat store: ready sources, batches, auto-post to the board, failures', { skip: !url && 'CHAT_INBOX_TEST_PG_URL not set' }, async t => {
  const admin = new pg.Pool({ connectionString: url });
  const db = 'chat_bot_' + randomBytes(4).toString('hex');
  await admin.query(`create database ${db}`);
  const target = new URL(url!);
  target.pathname = '/' + db;
  const owner = new pg.Pool({ connectionString: target.toString() });
  let bot: pg.Pool | undefined;
  t.after(async () => {
    await Promise.all([bot?.end(), owner.end()]);
    await admin.query(`drop database if exists ${db}`).catch(() => {});
    await admin.end();
  });
  await owner.query(`do $$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
    if not exists (select from pg_roles where rolname = 'chat_test_bot') then create role chat_test_bot login; end if;
  end $$;`);
  for (const name of migrations) await owner.query(await readFile(new URL(`../../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'));
  await owner.query('grant service_role to chat_test_bot');
  bot = new pg.Pool({ connectionString: Object.assign(new URL(target), { username: 'chat_test_bot' }).toString(), options: '-c role=service_role' });

  // A team with a LINE source and a Discord source (set up as the owner would).
  const { rows: [acct] } = await owner.query(`insert into pawprint_team.accounts (provider, subject, display_name) values ('github','1','小貓A') returning id`);
  const { rows: [team] } = await owner.query(`insert into pawprint_team.teams (name, created_by, creation_key) values ('測試組',$1,$2) returning id`, [acct.id, randomUUID()]);
  await owner.query(`insert into pawprint_team.members (team_id, account_id, role) values ($1,$2,'owner')`, [team.id, acct.id]);
  await owner.query(`insert into pawprint_team.boards (team_id, board_id, snapshot) values ($1,'main',$2)`, [team.id,
    JSON.stringify({ boardId: 'main', revision: 3, items: [{ id: 'n1', type: 'note', text: '舊便利貼', x: 100, y: 50, w: 200, h: 112, tags: [], version: 1 }], conflicts: [], git: null })]);
  const source = async (kind: string, ref: string) => (await owner.query(`insert into public.chat_sources (team_id, kind, external_ref, label, guild_id)
    values ($1,$2,$3,$4,$5) returning id`, [team.id, kind, ref, kind === 'discord' ? 'Discord' : '期末群', kind === 'discord' ? snowflake(2) : null])).rows[0].id;
  const line = await source('line_upload', sha('期末群')), discord = await source('discord', snowflake(1));
  const add = async (src: string, n: number, body: string, kind = 'text') => owner.query(`insert into public.chat_messages
    (source_id, external_key, sent_at, speaker, body, kind) values ($1,$2,$3,'小貓A',$4,$5)`,
  [src, 'k' + n, new Date(Date.UTC(2026, 10, 30, 6, n)), body, kind]);
  await add(line, 1, '前文：大家看一下');
  await owner.query(`update public.chat_messages set prefilter = 'keep', batch_id = null where external_key = 'k1'`);
  await owner.query(`insert into public.chat_batches (source_id, trigger, status) values ($1,'upload','done')`, [line]);
  await owner.query(`update public.chat_messages set batch_id = (select max(id) from public.chat_batches) where external_key = 'k1'`);
  await add(line, 2, '我們決定前端用 Vue 3');
  await add(line, 3, '[貼圖]', 'media');
  await add(line, 4, '@小貓B 12/3 前交爬蟲');
  await add(discord, 5, 'Discord 上的一句話');

  const store = createPgChatStore({ pool: bot });
  const now = new Date('2026-12-10T04:00:00Z');
  const ready = await store.readySource({ now, discordMinMessages: 40, discordMaxWaitMs: 7_200_000 });
  assert.equal(ready?.id, line, 'LINE uploads are ready at once; Discord waits for more messages');
  assert.equal((await store.readySource({ now: new Date(Date.now() + 3 * 3600_000), discordMinMessages: 40, discordMaxWaitMs: 7_200_000 }))?.id, line);

  const answers = [
    { items: [
      { kind: 'decision', title: '前端用 Vue 3', detail: '', owners: [], due_text: null, due_date: null, meeting_at: null, message_ids: ['m1'], confidence: 0.92 },
      { kind: 'task', title: '交爬蟲', detail: '全國資料', owners: ['小貓B'], due_text: '12/3', due_date: null, meeting_at: null, message_ids: ['m2'], confidence: 0.5 },
    ] },
  ];
  const seen: any[] = [];
  const llm = { create: async (body: any) => { seen.push(JSON.parse(body.messages[0].content)); return { content: [{ type: 'text', text: JSON.stringify(answers.shift() ?? { items: [] }) }] }; } };
  const worker = createChatWorker({
    store, llm, budget: { guarded: (_g, _p, call) => call() }, log: () => {}, now: () => now,
    cfg: { ...DEFAULT_CHAT_WORKER, model: 'hub-llm', groupId: 'g' },
  });
  assert.deepEqual(await worker.tick(), { chat: 'done', inserted: 2, posted: 1, duplicates: 0 });
  assert.deepEqual(seen[0].messages.map((m: any) => m.text), ['我們決定前端用 Vue 3', '@小貓B 12/3 前交爬蟲']);
  assert.deepEqual(seen[0].context.map((m: any) => m.text), ['前文：大家看一下']);
  assert.deepEqual(seen[0].team_members, ['小貓A']);

  // Context follows (sent_at, id): a message from the same minute just before the batch still counts.
  const ids = (await owner.query(`select id from public.chat_messages where source_id = $1 and external_key in ('k1','k2') order by external_key`, [line])).rows.map(r => Number(r.id));
  await owner.query(`update public.chat_messages set sent_at = $2 where id = $1`, [ids[0], new Date(Date.UTC(2026, 10, 30, 6, 2))]);
  assert.deepEqual((await store.context(line, { sentAt: new Date(Date.UTC(2026, 10, 30, 6, 2)), id: ids[1] }, 3)).map(m => m.body), ['前文：大家看一下']);
  assert.deepEqual(await store.context(line, { sentAt: new Date(Date.UTC(2026, 10, 30, 6, 2)), id: ids[0] }, 3), []);

  const items = (await owner.query(`select title, status, auto_posted, note_id, due_date::text, owners from public.chat_items order by confidence desc`)).rows;
  assert.deepEqual(items.map(i => [i.title, i.status, i.auto_posted, i.due_date, i.owners]), [
    ['前端用 Vue 3', 'posted', true, null, []], ['交爬蟲', 'proposed', false, '2026-12-03', ['小貓B']],
  ]);
  const board = (await owner.query(`select snapshot from pawprint_team.boards where team_id = $1`, [team.id])).rows[0].snapshot;
  const note = board.items.find((i: any) => i.id === items[0].note_id);
  assert.equal(board.revision, 4);
  assert.equal(note.ownerId, undefined);
  assert.deepEqual([note.x, note.y], [100 - 320, 50], 'placed in a lane left of existing cards');
  assert.match(note.text, /^【決定】前端用 Vue 3\n\n來自 LINE「期末群」 · 11\/30$/);
  const prefilters = (await owner.query(`select external_key, prefilter from public.chat_messages where source_id = $1 order by external_key`, [line])).rows;
  assert.deepEqual(prefilters.map(r => r.prefilter), ['keep', 'keep', 'drop:media', 'keep']);
  assert.equal(await store.requestsSince(new Date('2026-12-09T16:00:00Z')), 1);

  // Re-running the same answer does not duplicate items.
  await owner.query(`update public.chat_messages set batch_id = null where source_id = $1 and prefilter = 'keep' and external_key <> 'k1'`, [line]);
  const again = await store.beginBatch(line, 'retry', [], []);
  const keys = (await owner.query(`select item_key, kind, title, confidence from public.chat_items`)).rows;
  const dup = await store.finishBatch({ batchId: again, source: { id: line, teamId: team.id, kind: 'line_upload', label: '期末群' },
    items: keys.map(k => ({ kind: k.kind, title: k.title, detail: '', owners: [], dueDate: null, dueText: null, meetingAt: null,
      confidence: k.confidence, messageIds: [], itemKey: k.item_key })), autoPostMin: 0.7, llmRequests: 0 });
  assert.deepEqual(dup, { inserted: 0, posted: 0, duplicates: 2 });
  await owner.query(`update public.chat_messages set batch_id = $2 where source_id = $1 and batch_id is null`, [line, again]);

  // A failed batch puts the kept messages back with a retry time; three failures and they stop.
  await owner.query(`update public.chat_messages set batch_id = null, prefilter = null where source_id = $1 and external_key = 'k2'`, [line]);
  const failed = await store.beginBatch(line, 'upload', [Number((await owner.query(`select id from public.chat_messages where external_key = 'k2'`)).rows[0].id)], []);
  await store.failBatch({ batchId: failed, code: 'DAILY_LIMIT', llmRequests: 1, retryAfter: new Date('2026-12-10T04:30:00Z') });
  const back = (await owner.query(`select batch_id, attempts, retry_after from public.chat_messages where external_key = 'k2'`)).rows[0];
  assert.deepEqual([back.batch_id, back.attempts, back.retry_after.toISOString()], [null, 1, '2026-12-10T04:30:00.000Z']);
  assert.equal((await store.pending(line, now, 10)).length, 0, 'not before retry_after');
  assert.equal((await store.pending(line, new Date('2026-12-10T04:31:00Z'), 10)).length, 1);
  assert.equal((await owner.query(`select status, error_code from public.chat_batches where id = $1`, [failed])).rows[0].error_code, 'DAILY_LIMIT');
  // Running out of the shared allowance is not the messages' fault: no attempt is used up.
  const quota = await store.beginBatch(line, 'upload', [Number((await owner.query(`select id from public.chat_messages where external_key = 'k2'`)).rows[0].id)], []);
  await store.failBatch({ batchId: quota, code: 'E-QUOTA', llmRequests: 0, countAttempt: false, retryAfter: new Date('2026-12-10T16:00:00Z') });
  const waited = (await owner.query(`select batch_id, attempts from public.chat_messages where external_key = 'k2'`)).rows[0];
  assert.deepEqual([waited.batch_id, waited.attempts], [null, 1]);

  // A batch left running by a restart is taken back after a while.
  const k2 = Number((await owner.query(`select id from public.chat_messages where external_key = 'k2'`)).rows[0].id);
  const stuck = await store.beginBatch(line, 'upload', [k2], []);
  assert.equal(await store.recoverStale(new Date(Date.now() - 60_000)), 0, 'a fresh batch is left alone');
  await owner.query(`update public.chat_batches set started_at = now() - interval '1 hour' where id = $1`, [stuck]);
  assert.equal(await store.recoverStale(new Date(Date.now() - 60_000)), 1);
  const freed = (await owner.query(`select batch_id, attempts from public.chat_messages where id = $1`, [k2])).rows[0];
  assert.deepEqual([freed.batch_id, freed.attempts], [null, 2]);
  assert.deepEqual(Object.values((await owner.query(`select status, error_code from public.chat_batches where id = $1`, [stuck])).rows[0]), ['failed', 'STALE']);

  // Discord source: due sources, saving read messages (duplicates skipped), cursor and label, waiting after errors.
  const due = await store.discordDue(new Date(), 5);
  assert.deepEqual(due.map(d => [d.id, d.channelId, d.cursor]), [[discord, snowflake(1), null]]);
  const incoming = (n: number, body: string) => ({ externalKey: snowflake(100 + n), sentAt: new Date(Date.UTC(2026, 11, 10, 5, n)), speaker: '小貓B',
    speakerRef: snowflake(3), mentionRefs: [], body, masked: [], kind: 'text' as const });
  const next = new Date(Date.now() + 300_000);
  assert.equal(await store.saveDiscord({ sourceId: discord, messages: [incoming(1, '週五交簡報'), incoming(2, '好')], cursor: snowflake(102), nextFetchAt: next, label: '#專題' }), 2);
  assert.equal(await store.saveDiscord({ sourceId: discord, messages: [incoming(2, '好')], cursor: snowflake(102), nextFetchAt: next }), 0);
  const src = (await owner.query(`select cursor, label, next_fetch_at from public.chat_sources where id = $1`, [discord])).rows[0];
  assert.deepEqual([src.cursor, src.label, src.next_fetch_at.getTime()], [snowflake(102), '#專題', next.getTime()]);
  assert.deepEqual(await store.discordDue(new Date(), 5), [], 'not due before next_fetch_at');
  assert.equal((await store.discordDue(new Date(next.getTime() + 1), 5)).length, 1);
  await store.deferDiscord(discord, new Date(next.getTime() + 3600_000));
  assert.deepEqual(await store.discordDue(new Date(next.getTime() + 1), 5), []);
  await owner.query(`update public.chat_sources set enabled = false where id = $1`, [discord]);
  assert.deepEqual(await store.discordDue(new Date(next.getTime() + 7200_000), 5), [], 'turned-off sources are not read');
  const stored = (await owner.query(`select speaker, speaker_ref, body from public.chat_messages where source_id = $1 and speaker = '小貓B' order by sent_at`, [discord])).rows;
  assert.deepEqual(stored.map(r => r.body), ['週五交簡報', '好']);

  // 📌: a message goes straight onto the board as a pinned item, is not classified again, and pinning twice is a no-op.
  const pinMsg = { ...incoming(2, '好'), body: '改成週六交\n記得附影片' };
  const first = await store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: pinMsg, accountId: acct.id });
  assert.equal(first.status, 'posted');
  const pinItem = (await owner.query(`select kind, title, detail, origin, status, note_id, decided_by from public.chat_items where id = $1`, [first.itemId])).rows[0];
  assert.deepEqual([pinItem.kind, pinItem.title, pinItem.detail, pinItem.origin, pinItem.status, pinItem.decided_by], [null, '改成週六交', '記得附影片', 'pin', 'posted', acct.id]);
  const pinBoard = (await owner.query(`select snapshot from pawprint_team.boards where team_id = $1`, [team.id])).rows[0].snapshot;
  assert.match(pinBoard.items.find((i: any) => i.id === pinItem.note_id).text, /^【待分類】改成週六交/);
  const pinned = (await owner.query(`select pinned_by, batch_id is not null as claimed, body from public.chat_messages where source_id = $1 and external_key = $2`, [discord, snowflake(102)])).rows[0];
  assert.deepEqual([pinned.pinned_by, pinned.claimed, pinned.body], [acct.id, true, '改成週六交\n記得附影片'], 'an already stored message takes the pinned text and leaves the AI queue');
  assert.equal((await store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: pinMsg, accountId: acct.id })).status, 'already');
  // Unposted and re-typed on the web, then pinned again: the note follows the item as it is now.
  await owner.query(`update public.chat_items set status = 'proposed', note_id = null, kind = 'decision', title = '週六交（確定）' where id = $1`, [first.itemId]);
  assert.equal((await store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: pinMsg, accountId: acct.id })).status, 'posted');
  const repin = (await owner.query(`select snapshot from pawprint_team.boards where team_id = $1`, [team.id])).rows[0].snapshot;
  assert.match(repin.items.find((i: any) => i.id === pinItem.note_id).text, /^【決定】週六交（確定）/);
  // A message inside a running AI batch moves to the pin batch, so a failed AI batch does not requeue it.
  const ai = await store.beginBatch(discord, 'schedule', [Number((await owner.query(`select id from public.chat_messages where source_id = $1 and external_key = $2`, [discord, snowflake(101)])).rows[0].id)], []);
  await store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: incoming(1, '週五交簡報'), accountId: acct.id });
  await store.failBatch({ batchId: ai, code: 'X', llmRequests: 0, retryAfter: new Date(0) });
  assert.notEqual((await owner.query(`select batch_id from public.chat_messages where source_id = $1 and external_key = $2`, [discord, snowflake(101)])).rows[0].batch_id, null);
  // A successful AI batch whose only message was pinned meanwhile adds nothing.
  const k103 = (await owner.query(`insert into public.chat_messages (source_id, external_key, sent_at, speaker, body) values ($1,$2,now(),'小貓B','決定用 Supabase') returning id`, [discord, snowflake(103)])).rows[0].id;
  const live = await store.beginBatch(discord, 'schedule', [Number(k103)], []);
  await store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: { ...incoming(3, '決定用 Supabase'), externalKey: snowflake(103) }, accountId: acct.id });
  const late = await store.finishBatch({ batchId: live, source: { id: discord, teamId: team.id, kind: 'discord', label: '#專題' }, autoPostMin: 0.7, llmRequests: 1,
    items: [{ kind: 'decision', title: '用 Supabase', detail: '', owners: [], dueDate: null, dueText: null, meetingAt: null, confidence: 0.9,
      messageIds: [Number(k103)], itemKey: 'f'.repeat(64) }] });
  assert.deepEqual(late, { inserted: 0, posted: 0, duplicates: 1 });
  // Overlap with finishBatch (board locked, then a key-share on the source from an item insert): the pin waits instead of deadlocking.
  const held = await owner.connect();
  try {
    await held.query('begin');
    await held.query(`select 1 from pawprint_team.boards where team_id = $1 and board_id = 'main' for update`, [team.id]);
    const racing = store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: { ...incoming(5, '重疊時的決定'), externalKey: snowflake(105) }, accountId: acct.id });
    await new Promise(r => setTimeout(r, 300));
    await held.query(`select 1 from public.chat_sources where id = $1 for key share`, [discord]);
    await held.query('commit');
    assert.equal((await racing).status, 'posted');
  } finally { held.release(); }
  // Web inbox order (board, then the item) overlapping a re-pin of that item: the pin waits, no deadlock.
  const web = await owner.connect();
  try {
    await web.query('begin');
    await web.query(`select 1 from pawprint_team.boards where team_id = $1 and board_id = 'main' for update`, [team.id]);
    await web.query(`select 1 from public.chat_items where id = $1 for update`, [first.itemId]);
    const repinning = store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: pinMsg, accountId: acct.id });
    await new Promise(r => setTimeout(r, 300));
    await web.query(`update public.chat_items set status = 'proposed', note_id = null where id = $1`, [first.itemId]);
    await web.query('commit');
    assert.equal((await repinning).status, 'posted');
  } finally { web.release(); }
  // Ingestion order (source, then a new message) overlapping a pin of that same message: the pin waits, no deadlock.
  const ingest = await owner.connect();
  try {
    await ingest.query('begin');
    await ingest.query(`update public.chat_sources set next_fetch_at = now() where id = $1`, [discord]);
    await ingest.query(`insert into public.chat_messages (source_id, external_key, sent_at, speaker, body) values ($1,$2,now(),'小貓B','同時進來')`, [discord, snowflake(107)]);
    const pinning = store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: { ...incoming(7, '同時進來'), externalKey: snowflake(107) }, accountId: acct.id });
    await new Promise(r => setTimeout(r, 300));
    await ingest.query('commit');
    assert.equal((await pinning).status, 'posted');
  } finally { ingest.release(); }
  // A long single line keeps its overflow in the detail.
  const long = await store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(1), message: { ...incoming(6, 'x'), body: '甲'.repeat(60) + '週五交', externalKey: snowflake(106) }, accountId: acct.id });
  assert.deepEqual(Object.values((await owner.query(`select title, detail from public.chat_items where id = $1`, [long.itemId])).rows[0]), ['甲'.repeat(60), '…週五交']);
  // A new message in a channel without a source: the source is created switched off.
  const fresh = await store.pinDiscord({ teamId: team.id, guildId: snowflake(2), channelId: snowflake(4), message: { ...incoming(9, '新頻道的決定\n第二行'), externalKey: snowflake(109) }, accountId: acct.id });
  assert.equal(fresh.status, 'posted');
  const freshSrc = (await owner.query(`select enabled from public.chat_sources where team_id = $1 and external_ref = $2`, [team.id, snowflake(4)])).rows[0];
  assert.equal(freshSrc.enabled, false);
  assert.deepEqual(Object.values((await owner.query(`select title, detail from public.chat_items where id = $1`, [fresh.itemId])).rows[0]), ['新頻道的決定', '第二行']);
  assert.equal((await store.pending(discord, new Date(Date.now() + 86_400_000), 50)).some(m => m.externalKey === snowflake(102)), false);
});
