// 聊天收件匣的資料表與 pawprint_team.chat_* 函式。
// 需要一個可以建資料庫的 PostgreSQL：CHAT_INBOX_TEST_PG_URL=postgres://postgres@/postgres?host=/tmp/pgc&port=55433
// 沒設就略過（CI 沒有資料庫；本機或部署前跑）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { chatDb, discordId, sha, skip } from './chat-db.ts';

const line = (key: string, minute: number, body: string, kind = 'text') =>
  ({ key: 'line:' + sha(key), sent_at: `2026-11-30T12:${String(minute).padStart(2, '0')}:00Z`, speaker: '小貓A', body, kind, masked: [] });

test('chat inbox: upload, inbox, decide, sources and access rules', { skip }, async t => {
  const f = await chatDb(t);
  const g = await f.team();
  const team = g.id, lead = g.lead.token, member = g.member.token, stranger = g.stranger.token;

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
    [{ channel_id: channel, guild_id: guild, enabled: true, label: null }]);
  // Unlinking the channel turns the source off; the owner can also turn it off without a link.
  await f.service.query('delete from public.team_discord_links where channel_id = $1', [channel]);
  const enabled = async () => (await f.service.query(`select enabled from public.chat_sources where kind = 'discord' and external_ref = $1`, [channel])).rows[0].enabled;
  assert.equal(await enabled(), false);
  await f.service.query(`update public.chat_sources set enabled = true where kind = 'discord' and external_ref = $1`, [channel]);
  assert.equal((await setSource(lead, channel, true)).ok, false, 'turning on needs a link');
  assert.equal((await setSource(member, channel, false)).ok, false, 'owner only');
  assert.equal((await setSource(lead, channel, false)).ok, true);
  assert.equal(await enabled(), false);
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

test('chat inbox: paging with a full cursor and same-minute context', { skip }, async t => {
  const f = await chatDb(t);
  const g = await f.team();
  const team = g.id, member = g.member.token;
  const u = await f.first('select * from pawprint_team.chat_upload_line($1,$2,$3,$4,$5)', [member, team, '群', sha('same'),
    JSON.stringify(['m0', 'm1', 'm2', 'm3', 'm4', 'm5'].map((k, i) => line(k, i < 1 ? 1 : 10, k)))]);
  const msgs = (await f.service.query('select id, body from public.chat_messages where source_id = $1 order by sent_at, id', [u.source_id])).rows;

  // One pinned item made earlier, then four items in one statement (same created_at).
  const pinned = (await f.service.query(`insert into public.chat_items (team_id, source_id, item_key, title, origin, created_at)
    values ($1,$2,$3,'pin','pin', now() - interval '1 hour') returning id`, [team, u.source_id, sha('pin')])).rows[0].id;
  const same = (await f.service.query(`insert into public.chat_items (team_id, source_id, item_key, title)
    select $1, $2, encode(sha256(convert_to('k' || n, 'utf8')), 'hex'), 'item ' || n from generate_series(1, 4) n returning id`,
  [team, u.source_id])).rows.map((r: { id: string }) => r.id);
  await f.service.query('insert into public.chat_item_messages values ($1,$2)', [same[0], msgs[3].id]);

  const seen: string[] = [];
  let after: string | null = null;
  for (let i = 0; i < 10; i++) {
    const rows: Array<{ id: string }> = (await f.web.query('select * from pawprint_team.chat_inbox($1,$2,$3,1,$4)', [member, team, 'proposed', after])).rows;
    if (!rows.length) break;
    seen.push(rows[0].id);
    after = rows[0].id;
  }
  assert.equal(seen[0], pinned, 'pinned first');
  assert.deepEqual(seen.slice(1).sort(), [...same].sort(), 'every item once, none skipped');
  assert.equal(seen.length, 5);

  // A cursor item that was handled since still works.
  await f.service.query(`update public.chat_items set status = 'dismissed' where id = $1`, [seen[1]]);
  const rest = (await f.web.query('select id from pawprint_team.chat_inbox($1,$2,$3,10,$4)', [member, team, 'proposed', seen[1]])).rows;
  assert.deepEqual(rest.map((r: { id: string }) => r.id), seen.slice(2));

  // "View original": neighbours in the same minute are included, in order.
  const around = (await f.web.query('select * from pawprint_team.chat_item_sources($1,$2,$3)', [member, team, same[0]])).rows;
  assert.deepEqual(around.map((r: { body: string; linked: boolean }) => [r.body, r.linked]),
    [['m0', false], ['m1', false], ['m2', false], ['m3', true], ['m4', false], ['m5', false]]);

  // Upload limit: a repeated file is still answered; a new one past 30 uploads an hour is refused.
  await f.service.query(`insert into public.chat_uploads (source_id, file_sha256, total, inserted)
    select $1, encode(sha256(convert_to('fill' || n, 'utf8')), 'hex'), 0, 0 from generate_series(1, 29) n`, [u.source_id]);
  const up = (file: string) => f.first('select * from pawprint_team.chat_upload_line($1,$2,$3,$4,$5)',
    [member, team, '群', sha(file), JSON.stringify([line(file, 20, file)])]);
  assert.equal((await up('same')).repeated, true);
  await assert.rejects(up('new'), (e: { code: string }) => e.code === 'P4290');
});
