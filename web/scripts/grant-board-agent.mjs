import { createHash, randomBytes } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import pg from 'pg';

// Run as a DB operator. The web service only has SELECT on these grants.
const [group, sponsor, board, name, permissions, output] = process.argv.slice(2);
const scopes = permissions?.split(',') ?? [];
if (process.argv.length !== 8 || !/^[\w-]{1,64}$/.test(board ?? '') ||
    !name?.trim() || name.length > 80 || !scopes.length ||
    scopes.some(scope => !['read','write','reply','git:sync'].includes(scope))) {
  throw Error('Usage: node scripts/grant-board-agent.mjs GROUP SPONSOR_MEMBER_UUID BOARD AGENT_NAME read,write,reply NEW_TOKEN_FILE');
}
const token = 'gb_' + randomBytes(32).toString('base64url');
const digest = createHash('sha256').update(token).digest('hex');
const pool = new pg.Pool({database:process.env.PGDATABASE || 'hub'});
const file = await open(output, 'wx', 0o600);
try {
  await file.writeFile(token + '\n');
  await file.sync();
  const { rows } = await pool.query(
    `insert into git_board.agent_grants (group_id,sponsor_id,board_id,name,scopes,token_hash,expires_at)
     select m.group_id,m.id,$3,$4,$5::text[],$6,now()+interval '7 days' from public.members m
     where m.group_id=$1 and m.id=$2 and m.status='active' returning id,expires_at`,
    [group, sponsor, board, name, scopes, digest]);
  if (!rows.length) throw Error('Sponsor must be an active member of the board group');
  console.log('Grant %s expires %s', rows[0].id, rows[0].expires_at.toISOString());
} catch (error) {
  await unlink(output);
  throw error;
} finally {
  await file.close();
  await pool.end();
}
