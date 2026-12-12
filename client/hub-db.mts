export function createHubDb({ pool, groupId }) {
  if (!/^[a-z][a-z0-9-]{1,62}$/.test(groupId)) throw new Error('invalid group_id');
  const scope = "'" + groupId + "'"; // restricted identifier above; never a caller-controlled SQL fragment
  const requireGroup = (id) => { if (id !== groupId) throw new Error('Group boundary'); };

  async function tx(fn) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      const r = await fn(c);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  async function audit({ groupId: auditGroup = null, actorType, actorId, action, targetTable = null, targetId = null, requestId = null, details = {} }: {
    groupId?: string | null, actorType: string, actorId: string, action: string,
    targetTable?: string | null, targetId?: string | null, requestId?: string | null, details?: Record<string, unknown>,
  }, c = pool) {
    auditGroup ??= groupId;
    requireGroup(auditGroup);
    await c.query(
      `insert into public.audit_log (group_id, actor_type, actor_id, action, target_table, target_id, request_id, details)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [auditGroup, actorType, actorId, action, targetTable, targetId, requestId, details],
    );
  }

  return { tx, audit, scope, requireGroup };
}
