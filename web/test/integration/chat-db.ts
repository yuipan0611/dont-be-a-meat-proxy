// 聊天收件匣整合測試共用：建一個全新的資料庫、套用相關 migration、準備 web 與 bot 兩種角色的連線。
// 需要 CHAT_INBOX_TEST_PG_URL（可建庫的 PostgreSQL 管理者連線）；沒設就略過。
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type test from 'node:test';
import pg, { type Pool } from 'pg';

export const pgUrl = process.env.CHAT_INBOX_TEST_PG_URL;
export const skip = !pgUrl && 'CHAT_INBOX_TEST_PG_URL not set';
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
// Discord id 用算的，不寫死，發佈掃描才不會誤判。
export const discordId = (n: number) => '7' + '0'.repeat(16) + n;

const migrations = [
  '20261209000000_pawprint_teams', '20261209000100_pawprint_database_connect', '20261210000100_team_discord_links',
  '20261210000200_team_events', '20261210000400_pawprint_account_names', '20261210000500_pawprint_linked_identities',
  '20261211000000_chat_inbox',
];

export async function chatDb(t: test.TestContext) {
  const admin = new pg.Pool({ connectionString: pgUrl });
  const db = 'chat_inbox_' + randomBytes(4).toString('hex');
  await admin.query(`create database ${db}`);
  const target = new URL(pgUrl!);
  target.pathname = '/' + db;
  const as = (user: string) => Object.assign(new URL(target), { username: user, password: '' }).toString();
  const owner = new pg.Pool({ connectionString: target.toString() });
  let web: Pool | undefined, service: Pool | undefined;
  t.after(async () => {
    await Promise.all([web?.end(), service?.end(), owner.end()]);
    // All pools are closed, so a plain drop works; never force it (that kills connections other code still holds).
    await admin.query(`drop database if exists ${db}`).catch(() => {});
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
  const webPool = web = new pg.Pool({ connectionString: as('chat_test_web') });
  // Every pooled connection acts as service_role, like the bot's hub_app login.
  service = new pg.Pool({ connectionString: as('chat_test_bot'), options: '-c role=service_role' });
  const first = async (sql: string, args: unknown[] = []) => (await webPool.query(sql, args)).rows[0];
  /** 建帳號並登入；回傳 cookie 原值與它的雜湊（函式用雜湊）。 */
  async function person(n: number) {
    const raw = 'session-' + n + '-' + randomUUID();
    const token = sha(raw);
    await first('select pawprint_team.start_session($1,$2,$3,$4,$5)', ['github', 'gh' + n, '小貓' + n, token, null]);
    return { raw, token };
  }
  /** 一個 owner 和一個組員的小組。 */
  async function team() {
    const lead = await person(1), member = await person(2), stranger = await person(3);
    const id = (await first('select pawprint_team.create_team($1,$2,$3) as id', [lead.token, '測試組', randomUUID()])).id as string;
    const code = randomUUID();
    await first('select pawprint_team.create_invite($1,$2,$3)', [lead.token, id, sha(code)]);
    await first('select pawprint_team.join_team($1,$2)', [member.token, sha(code)]);
    return { id, lead, member, stranger };
  }
  return { owner, web: webPool, service, first, person, team };
}
