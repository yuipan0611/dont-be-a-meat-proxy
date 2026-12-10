// 聊天收件匣的資料表與 pawprint_team.chat_* 函式。
// 需要一個可以建資料庫的 PostgreSQL：CHAT_INBOX_TEST_PG_URL=postgres://postgres@/postgres?host=/tmp/pgc&port=55433
// 沒設就略過（CI 沒有資料庫；本機或部署前跑）。
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg, { type Pool } from 'pg';

const url = process.env.CHAT_INBOX_TEST_PG_URL;
const migrations = [
  '20261209000000_pawprint_teams', '20261209000100_pawprint_database_connect', '20261210000100_team_discord_links',
  '20261210000200_team_events', '20261210000400_pawprint_account_names', '20261210000500_pawprint_linked_identities',
  '20261211000000_chat_inbox',
];
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
// Discord id 用算的，不寫死，發佈掃描才不會誤判。
const discordId = (n: number) => '7' + '0'.repeat(16) + n;

async function fixture(t: test.TestContext) {
  const admin = new pg.Pool({ connectionString: url });
  const db = 'chat_inbox_' + randomBytes(4).toString('hex');
  await admin.query(`create database ${db}`);
  const target = new URL(url!);
  target.pathname = '/' + db;
  const owner = new pg.Pool({ connectionString: target.toString() });
  let web: Pool | undefined, service: Pool | undefined;
  t.after(async () => {
    await Promise.all([web?.end(), service?.end(), owner.end()]);
    await admin.query(`drop database ${db} with (force)`);
    await admin.end();
  });
  await owner.query(`do $$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
    if not exists (select from pg_roles where rolname = 'chat_test_web') then create role chat_test_web login; end if;
    if not exists (select from pg_roles where rolname = 'chat_test_bot') then create role chat_test_bot login; end if;
  end $$;`);
  for (const name of migrations) {
    await owner.query(await readFile(new URL(`../../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'));
  }
  await owner.query('grant hub_pawprint_web to chat_test_web; grant service_role to chat_test_bot;');
  const as = (user: string) => Object.assign(new URL(target), { username: user, password: '' }).toString();
  web = new pg.Pool({ connectionString: as('chat_test_web') });
  // Every pooled connection acts as service_role, like the bot's hub_app login.
  service = new pg.Pool({ connectionString: as('chat_test_bot'), options: '-c role=service_role' });
  const webPool = web;
  const first = async (sql: string, args: unknown[] = []) => (await webPool.query(sql, args)).rows[0];
  async function person(n: number) {
    const token = sha('token-' + n + randomUUID());
    await first('select pawprint_team.start_session($1,$2,$3,$4,$5)', ['github', 'gh' + n, '小貓' + n, token, null]);
    return token;
  }
  return { owner, web: webPool, service, first, person };
}

const line = (key: string, minute: number, body: string, kind = 'text') =>
  ({ key: 'line:' + sha(key), sent_at: `2026-11-30T12:${String(minute).padStart(2, '0')}:00Z`, speaker: '小貓A', body, kind, masked: [] });

test('chat inbox: upload, inbox, decide, sources and access rules', { skip: !url && 'CHAT_INBOX_TEST_PG_URL not set' }, async t => {
  const f = await fixture(t);
  const lead = await f.person(1), member = await f.person(2), stranger = await f.person(3);
  const team = (await f.first('select pawprint_team.create_team($1,$2,$3) as id', [lead, '測試組', randomUUID()])).id;
  const code = 'c'.repeat(22);
  await f.first('select pawprint_team.create_invite($1,$2,$3)', [lead, team, sha(code)]);
  await f.first('select pawprint_team.join_team($1,$2)', [member, sha(code)]);

  // The web role still cannot touch the tables directly.
  await assert.rejects(f.web.query('select * from public.chat_messages'), (e: { code: string }) => e.code === '42501');

  const upload = (token: string, file: string, messages: unknown[]) =>
    f.first('select * from pawprint_team.chat_upload_line($1,$2,$3,$4,$5)', [token, team, '期末群組', sha(file), JSON.stringify(messages)]);
  const day = [line('a', 1, '@小貓B 12/3 前交爬蟲'), line('b', 2, '[貼圖]', 'media'), line('c', 3, '好')];
  assert.equal(await upload(stranger, 'f1', day), undefined, 'non-member gets nothing');
  const u1 = await upload(member, 'f1', day);
  assert.deepEqual([u1.total, u1.inserted, u1.repeated], [3, 3, false]);
  const again = await upload(lead, 'f1', day);
  assert.deepEqual([again.upload_id, again.inserted, again.repeated], [u1.upload_id, 3, true]);
  // A later export that contains the earlier one only adds the new message.
  const u2 = await upload(member, 'f2', [...day, line('d', 4, '決定用 Vue 3')]);
  assert.deepEqual([u2.source_id, u2.total, u2.inserted, u2.repeated], [u1.source_id, 4, 1, false]);
  await assert.rejects(upload(member, 'f3', Array.from({ length: 5001 }, (_, i) => line('x' + i, 1, 'x'))),
    (e: { code: string }) => e.code === '22023');

  // The bot (service_role) classifies: one auto-posted item and one inbox item.
  const msgs = (await f.service.query('select id, external_key from public.chat_messages where source_id = $1 order by sent_at', [u1.source_id])).rows;
  assert.equal(msgs.length, 4);
  const insertItem = async (key: string, status: string, note: string | null, message: number) => {
    const item = (await f.service.query(`insert into public.chat_items (team_id, source_id, item_key, kind, title, status, note_id, auto_posted, confidence)
      values ($1,$2,$3,'task',$4,$5,$6,$5 = 'posted',0.9) returning id`, [team, u1.source_id, sha(key), '交爬蟲 ' + key, status, note])).rows[0].id;
    await f.service.query('insert into public.chat_item_messages values ($1,$2)', [item, message]);
    return item;
  };
  const posted = await insertItem('p', 'posted', 'chat-p', msgs[0].id);
  const proposed = await insertItem('q', 'proposed', null, msgs[3].id);
  await assert.rejects(f.service.query(`insert into public.chat_items (team_id, source_id, item_key, title) values ($1,$2,$3,'x')`,
    [team, u1.source_id, sha('p')]), (e: { code: string }) => e.code === '23505', 'same item key twice');
  // The bot can lock and write board snapshots for auto-posting.
  await f.service.query('select snapshot from pawprint_team.boards where team_id = $1 for update', [team]);

  const inbox = async (token: string, status: string) =>
    (await f.web.query('select * from pawprint_team.chat_inbox($1,$2,$3,50,null)', [token, team, status])).rows;
  assert.deepEqual((await inbox(member, 'posted')).map((r: Record<string, unknown>) => [r.id, r.auto_posted, r.source_kind, r.message_count]),
    [[posted, true, 'line_upload', 1]]);
  assert.equal((await inbox(stranger, 'proposed')).length, 0);
  const sources = (await f.web.query('select * from pawprint_team.chat_item_sources($1,$2,$3)', [member, team, proposed])).rows;
  assert.deepEqual(sources.map((r: Record<string, unknown>) => [r.body, r.linked]),
    [['@小貓B 12/3 前交爬蟲', false], ['[貼圖]', false], ['好', false], ['決定用 Vue 3', true]]);
  assert.equal((await f.web.query('select * from pawprint_team.chat_item_sources($1,$2,$3)', [stranger, team, proposed])).rows.length, 0);

  const decide = (token: string, item: string, action: string, note: string | null = null) =>
    f.first('select * from pawprint_team.chat_decide($1,$2,$3,$4,$5)', [token, team, item, action, note]);
  assert.equal(await decide(stranger, posted, 'unpost'), undefined);
  const undone = await decide(member, posted, 'unpost');
  assert.deepEqual([undone.status, undone.note_id], ['proposed', null]);
  assert.equal(await decide(member, posted, 'unpost'), undefined, 'cannot undo twice');
  assert.equal(await decide(member, posted, 'post'), undefined, 'post needs a note id');
  assert.equal((await decide(lead, posted, 'post', 'chat-p2')).status, 'posted');
  assert.equal((await decide(member, proposed, 'dismiss')).status, 'dismissed');
  assert.equal(await decide(member, proposed, 'post', 'chat-x'), undefined, 'dismissed items must be restored first');
  assert.equal((await decide(member, proposed, 'restore')).status, 'proposed');
  const row = (await inbox(lead, 'posted'))[0];
  assert.deepEqual([row.id, row.auto_posted, row.decided_by_name], [posted, false, '小貓1']);

  assert.equal((await f.first('select pawprint_team.chat_edit($1,$2,$3,$4,$5,$6) as ok', [member, team, proposed, 'decision', '前端用 Vue 3', ''])).ok, true);
  assert.equal((await f.first('select pawprint_team.chat_edit($1,$2,$3,$4,$5,$6) as ok', [stranger, team, proposed, 'task', 'x', ''])).ok, false);

  // Discord sources: only the owner, only for a channel linked to this team.
  const channel = discordId(1), guild = discordId(2);
  await f.service.query('insert into public.team_discord_links (team_id, guild_id, channel_id) values ($1,$2,$3)', [team, guild, channel]);
  const setSource = (token: string, ch: string, on: boolean) =>
    f.first('select pawprint_team.chat_set_discord_source($1,$2,$3,$4) as ok', [token, team, ch, on]);
  assert.equal((await setSource(member, channel, true)).ok, false);
  assert.equal((await setSource(lead, discordId(9), true)).ok, false);
  assert.equal((await setSource(lead, channel, true)).ok, true);
  assert.deepEqual((await f.web.query('select * from pawprint_team.chat_discord_channels($1,$2)', [member, team])).rows,
    [{ channel_id: channel, guild_id: guild, enabled: true }]);
  const status = (await f.web.query('select * from pawprint_team.chat_inbox_status($1,$2)', [member, team])).rows;
  assert.deepEqual(status.map((r: Record<string, unknown>) => [r.source_kind, r.pending]), [['line_upload', 4], ['discord', 0]]);

  // Failed messages can be queued again.
  await f.service.query('update public.chat_messages set attempts = 3 where source_id = $1', [u1.source_id]);
  assert.equal((await f.first('select pawprint_team.chat_retry($1,$2,$3) as n', [stranger, team, u1.source_id])).n, 0);
  assert.equal((await f.first('select pawprint_team.chat_retry($1,$2,$3) as n', [member, team, u1.source_id])).n, 4);

  // Removing a member removes access.
  const memberId = (await f.first('select * from pawprint_team.team_for($1,$2)', [member, team])).member_id;
  await f.first('select pawprint_team.remove_member($1,$2,$3)', [lead, team, memberId]);
  assert.equal((await inbox(member, 'proposed')).length, 0);
});
