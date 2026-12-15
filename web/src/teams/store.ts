import { createHash } from 'node:crypto';

export const tokenDigest = token => createHash('sha256').update(token).digest('hex');
export const validInviteCode = code => typeof code === 'string' && /^[A-Za-z0-9_-]{22}$/.test(code);
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function createTeamStore(pool) {
  const rows = async (sql, args) => (await pool.query(sql, args)).rows;
  const first = async (sql, args) => (await rows(sql, args))[0] ?? null;
  const createTeamSql = 'select pawprint_team.create_team($1,$2,$3) as id';
  async function readBoard(client, token, team, board, lock) {
    const { rows: [row] } = await client.query('select pawprint_team.read_board($1,$2,$3,$4) as snapshot', [token, team, board, lock]);
    if (!row.snapshot) throw Object.assign(new Error('Board access denied'), { status: 403 });
    return row.snapshot;
  }
  async function writeBoard(client, token, team, board, snapshot) {
    const { rows: [row] } = await client.query(
      'select pawprint_team.write_board($1,$2,$3,$4) as ok', [token, team, board, JSON.stringify(snapshot)]);
    if (!row.ok) throw Object.assign(new Error('Board access denied'), { status: 403 });
  }
  async function transact(run) {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('begin');
      const result = await run(client);
      await client.query('commit');
      return result;
    } catch (error) {
      try { await client.query('rollback'); } catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  return {
    async startSession(provider, identity, token, previous) {
      const hint = identity.displayHint?.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
      const fallback = '組員 ' + tokenDigest(provider + ':' + identity.subject).slice(0, 5).toUpperCase();
      return first('select pawprint_team.start_session($1,$2,$3,$4,$5) as id', [
        provider, identity.subject, Array.from(hint || fallback).slice(0, 120).join(''), token, previous,
      ]);
    },
    endSession: token => pool.query('select pawprint_team.end_session($1)', [token]),
    session: token => first('select * from pawprint_team.session_account($1)', [token]),
    async linkIdentity(token, provider, subject) {
      return (await first('select pawprint_team.link_identity($1,$2,$3) as status', [token, provider, subject])).status;
    },
    async unlinkIdentity(token, provider) {
      return (await first('select pawprint_team.unlink_identity($1,$2) as ok', [token, provider])).ok;
    },
    identities: token => rows('select * from pawprint_team.my_identities($1)', [token]),
    async rename(token, name) {
      return (await first('select pawprint_team.set_display_name($1,$2) as ok', [token, name])).ok;
    },
    list: token => rows('select * from pawprint_team.my_teams($1)', [token]),
    get: (token, team) => first('select * from pawprint_team.team_for($1,$2)', [token, team]),
    members: (token, team) => rows('select * from pawprint_team.team_members($1,$2)', [token, team]),
    async removeMember(token, team, member) {
      return (await first('select pawprint_team.remove_member($1,$2,$3) as ok', [token, team, member])).ok;
    },
    async create(token, name, request) {
      return (await first(createTeamSql, [token, name, request])).id;
    },
    createFromTrial(token, name, request, prepare) {
      return transact(async client => {
        const { rows: [created] } = await client.query(createTeamSql, [token, name, request]);
        if (!created.id) return null;
        const board = await readBoard(client, token, created.id, 'main', true);
        if (board.revision === 0) {
          const { rows: [member] } = await client.query('select * from pawprint_team.team_for($1,$2)', [token, created.id]);
          if (!member) throw Object.assign(new Error('Board access denied'), { status: 403 });
          await writeBoard(client, token, created.id, 'main', prepare({ id: member.member_id, name: member.display_name }));
        }
        return created.id;
      });
    },
    async issue(token, team, code) {
      return (await first('select pawprint_team.create_invite($1,$2,$3) as expires_at', [token, team, tokenDigest(code)])).expires_at;
    },
    invites: (token, team) => rows('select * from pawprint_team.my_invites($1,$2)', [token, team]),
    async revoke(token, team, invite) {
      return (await first('select pawprint_team.revoke_invite($1,$2,$3) as ok', [token, team, invite])).ok;
    },
    inviteInfo: code => first('select * from pawprint_team.invite_info($1)', [tokenDigest(code)]),
    async join(token, code) {
      return (await first('select pawprint_team.join_team($1,$2) as id', [token, tokenDigest(code)])).id;
    },
    agents: (token, team) => rows('select * from pawprint_team.team_agents($1,$2)', [token, team]),
    agent: (token, team) => first('select * from pawprint_team.agent_for($1,$2)', [token, team]),
    async registerAgent(token, team, name, agentToken) {
      return (await first('select pawprint_team.register_agent($1,$2,$3,$4) as expires_at', [
        token, team, name, tokenDigest(agentToken),
      ])).expires_at;
    },
    async revokeAgent(token, team, id) {
      return (await first('select pawprint_team.revoke_agent($1,$2,$3) as ok', [token, team, id])).ok;
    },
    board(token, team) {
      return {
        get: id => readBoard(pool, token, team, id, false),
        transact(id, update) {
          return transact(async client => {
            const snapshot = await update(await readBoard(client, token, team, id, true));
            await writeBoard(client, token, team, id, snapshot);
            return snapshot;
          });
        },
      };
    },
  };
}
