import { randomUUID } from 'node:crypto';
import { createHubDb } from '../../../client/hub-db.mts';

export class AccountError extends Error {
  declare status: number;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const invalidInvite = () => new AccountError(403, '這個邀請連結已失效。請向組長取得新的連結。');
const signIn = () => new AccountError(401, '請先登入；若資格已撤銷請聯絡負責人');

export function createAccountStore({ pool, groupId, guildId, discordPreferences = false }) {
  const { tx, audit } = createHubDb({ pool, groupId });
  const fromLogins = 'from public.member_logins where group_id = $1 and (guild_id is null or guild_id = $2)';
  const logs = (client, where, ...args) => client.query(
    `select identity_id, member_id, group_id, display_name, role, provider, subject, display_hint ${fromLogins} ${where}`,
    [groupId, guildId, ...args],
  );
  const lookup = async (client, provider, subject) =>
    (await logs(client, 'and provider = $3 and subject = $4', provider, subject)).rows[0];
  const actor = member => `${member.provider}:${member.subject}`;
  const memberAudit = (client, member, action, targetTable, targetId, details?) => audit({
    actorType: 'member', actorId: actor(member), action, targetTable, targetId, details,
  }, client);
  const ownLogins = (memberId, client = pool) => logs(client, 'and member_id = $3 order by provider', memberId).then(r => r.rows);
  const activeInvite = "where group_id = $1 and used_at is null and revoked_at is null and expires_at > clock_timestamp() and role = 'member'";
  const inviteByHash = (client, tokenHash, suffix = '') => client.query(
    `select id, display_name from public.member_invites ${activeInvite} and token_hash = $2 ${suffix}`, [groupId, tokenHash],
  ).then(r => r.rows[0]);

  async function lockedMember(client, member) {
    // Link and unlink on the same member must observe one another before counting login methods.
    await client.query('select pg_advisory_xact_lock(hashtextextended($1::text, 10))', [member.member_id]);
    const methods = await ownLogins(member.member_id, client);
    if (!methods.some(method => method.identity_id === member.identity_id)) throw signIn();
    return methods;
  }
  async function attach(client, memberId, provider, { subject, displayHint }, via) {
    if (provider === 'discord') {
      await client.query('insert into public.discord_links (member_id, guild_id, discord_user_id) values ($1, $2, $3)',
        [memberId, guildId, subject]);
      if (discordPreferences) await client.query(`insert into project_management.discord_preferences (group_id,member_id,enabled)
        values ($1,$2,false) on conflict (group_id,member_id) do update set enabled=false`, [groupId, memberId]);
    } else {
      await client.query(`insert into public.member_identities (member_id, group_id, provider, subject, display_hint, linked_via)
        values ($1, $2, $3, $4, $5, $6)`, [memberId, groupId, provider, subject, displayHint, via]);
    }
  }
  async function accountChange(fn) {
    try { return await tx(fn); }
    catch (error) {
      if (error.code !== '23505') throw error;
      if (error.constraint === 'members_group_id_display_name_key') {
        throw new AccountError(409, '這個顯示名稱已有人使用，請向組長取得另一個邀請連結。');
      }
      throw new AccountError(409, '此登入方式已綁定。請先確認你使用的平台帳號。');
    }
  }

  return {
    async login(provider, subject) {
      const member = await lookup(pool, provider, subject);
      if (member) await memberAudit(pool, member, 'web.login', 'members', member.member_id);
      return member;
    },
    async session({ memberId, provider, identityId }) {
      return (await logs(pool, 'and member_id = $3 and provider = $4 and identity_id = $5',
        memberId, provider, identityId)).rows[0];
    },
    ownLogins,
    async invitePage(tokenHash) {
      if (!await inviteByHash(pool, tokenHash)) throw invalidInvite();
      return (await pool.query('select display_name from public.groups where id = $1', [groupId])).rows[0].display_name;
    },
    async listInvites() {
      return (await pool.query(`select id, display_name, expires_at from public.member_invites ${activeInvite}
        order by expires_at limit 100`, [groupId])).rows;
    },
    async createInvite(member, { tokenHash, displayName, hours }) {
      return tx(async client => {
        const { rows } = await client.query(`insert into public.member_invites (group_id, created_by, token_hash, display_name, expires_at)
          select group_id, id, $3, $4, clock_timestamp() + $5::int * interval '1 hour' from public.members
          where group_id = $1 and id = $2 and status = 'active' and role = 'owner' returning id, expires_at`,
        [groupId, member.member_id, tokenHash, displayName, hours]);
        if (!rows.length) throw new AccountError(403, '只有組長可以建立邀請。');
        await memberAudit(client, member, 'web.invite.create', 'member_invites', rows[0].id);
        return rows[0];
      });
    },
    async revokeInvite(member, id) {
      await tx(async client => {
        const { rowCount } = await client.query(`update public.member_invites set revoked_at = clock_timestamp()
          ${activeInvite} and id = $2 and exists (select from public.members
            where group_id = $1 and id = $3 and status = 'active' and role = 'owner')`, [groupId, id, member.member_id]);
        if (!rowCount) throw invalidInvite();
        await memberAudit(client, member, 'web.invite.revoke', 'member_invites', id);
      });
    },
    async acceptInvite(tokenHash, provider, identity) {
      return accountChange(async client => {
        const invite = await inviteByHash(client, tokenHash, 'for update');
        if (!invite) throw invalidInvite();
        if (await lookup(client, provider, identity.subject)) {
          throw new AccountError(409, '這個平台帳號已是該組組員，請直接登入。');
        }
        const id = randomUUID();
        const displayName = invite.display_name ?? `新組員 ${id.slice(0, 8)}`;
        await client.query('insert into public.members (id, group_id, display_name) values ($1, $2, $3)', [id, groupId, displayName]);
        await attach(client, id, provider, identity, 'invite');
        const consumed = await client.query(`update public.member_invites set used_at = clock_timestamp(), used_by_member = $3
          ${activeInvite} and id = $2`, [groupId, invite.id, id]);
        if (!consumed.rowCount) throw invalidInvite();
        const member = await lookup(client, provider, identity.subject);
        await memberAudit(client, member, 'web.invite.accept', 'member_invites', invite.id, { member_id: id });
        return member;
      });
    },
    async link(member, provider, identity) {
      await accountChange(async client => {
        const methods = await lockedMember(client, member);
        if (methods.some(method => method.provider === provider)) {
          throw new AccountError(409, '你已綁定此登入方式。');
        }
        await attach(client, member.member_id, provider, identity, 'settings');
        const linked = await lookup(client, provider, identity.subject);
        await memberAudit(client, member, 'web.identity.link', provider === 'discord' ? 'discord_links' : 'member_identities',
          linked.identity_id, { provider });
      });
    },
    async unlink(member, provider) {
      return tx(async client => {
        const methods = await lockedMember(client, member);
        const link = methods.find(method => method.provider === provider);
        if (!link) throw new AccountError(404, '找不到這個綁定。');
        if (methods.length === 1) throw new AccountError(409, '至少保留一種登入方式。');
        const table = provider === 'discord' ? 'discord_links' : 'member_identities';
        await client.query(`update public.${table} set status = 'unlinked', unlinked_at = clock_timestamp() where id = $1`,
          [link.identity_id]);
        await memberAudit(client, member, 'web.identity.unlink', table, link.identity_id, { provider });
        return link.identity_id === member.identity_id;
      });
    },
    async listDevices(memberId) {
      const { rows } = await pool.query(`select label, platform, token_id, status from public.devices
        where group_id = $1 and member_id = $2 and status <> 'revoked' order by issued_at desc`, [groupId, memberId]);
      return rows;
    },
  };
}
