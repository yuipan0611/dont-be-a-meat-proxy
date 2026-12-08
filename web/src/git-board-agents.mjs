import { createHash } from 'node:crypto';

export function agentAuthenticator(pool, groupId) {
  return async token => {
    if (typeof token !== 'string' || !/^gb_[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const hash = createHash('sha256').update(token).digest('hex');
    const { rows } = await pool.query(
      `select g.id, g.name, g.board_id, g.scopes
       from git_board.agent_grants g join public.members m on (m.id,m.group_id)=(g.sponsor_id,g.group_id)
       where g.group_id=$1 and g.token_hash=$2 and g.revoked_at is null
         and g.expires_at>now() and m.status='active'`, [groupId, hash]);
    const grant = rows[0];
    return grant ? {kind:'agent', group_id:groupId, member_id:grant.id, display_name:grant.name,
      boardIds:[grant.board_id], scopes:grant.scopes} : null;
  };
}
