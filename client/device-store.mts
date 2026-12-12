import { createHubDb } from './hub-db.mts';

export function createDeviceStore({ pool, groupId, actorType = 'bot' }) {
  const { tx, audit, scope, requireGroup } = createHubDb({ pool, groupId });
  return {
    audit,
    async issueDevice({ memberId, groupId, label, platform, tokenId, tokenPrefix, tokenHash, actorId, requestId }) {
      requireGroup(groupId);
      return tx(async (c) => {
        const { rows } = await c.query(
          `insert into public.devices (member_id, group_id, label, platform, token_id, token_prefix, token_hash, allowed_agents)
           select $1,$2,$3,$4,$5,$6,$7,array(
             select distinct a.agent_name from public.devices d
             cross join lateral unnest(d.allowed_agents) as a(agent_name)
             where d.member_id = $1 and d.group_id = $2 and d.platform = $4 and d.status = 'active'
             order by a.agent_name
           )
           where exists (select from public.members where id = $1 and group_id = $2 and status = 'active')
           returning allowed_agents`, [memberId, groupId, label, platform, tokenId, tokenPrefix, tokenHash]);
        if (!rows.length) throw new Error('Inactive member');
        await audit({ groupId, actorType, actorId, action: 'device.issue.request', targetTable: 'devices', targetId: tokenId, requestId, details: { platform, token_prefix: tokenPrefix } }, c);
        return rows[0].allowed_agents;
      });
    },

    async requestRevocation({ tokenId, memberId, actorId, reason, requestId }) {
      return tx(async (c) => {
        const r = await c.query(
          `update public.devices set status = 'revocation_pending', revocation_requested_at = now(), revoked_by = $3, revoke_reason = $4
            where group_id = ${scope} and token_id = $1 and member_id = $2 and status = 'active' returning group_id`, [tokenId, memberId, actorId, reason]);
        if (!r.rowCount) return false;
        await audit({ groupId: r.rows[0].group_id, actorType, actorId, action: 'device.revoke.request', targetTable: 'devices', targetId: tokenId, requestId, details: { reason } }, c);
        return true;
      });
    },

    async completeRevocation({ tokenId, actorId, requestId, configRevision }) {
      await tx(async (c) => {
        const r = await c.query(
          `update public.devices set status = 'revoked', revoked_at = now(), config_revision = coalesce($2, config_revision)
            where group_id = ${scope} and token_id = $1 and status = 'revocation_pending' returning group_id`, [tokenId, configRevision]);
        if (r.rowCount) await audit({ groupId: r.rows[0].group_id, actorType, actorId, action: 'device.revoke.applied', targetTable: 'devices', targetId: tokenId, requestId, details: { config_revision: configRevision } }, c);
      });
    },
  };
}
