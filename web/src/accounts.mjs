// One person = one web_accounts row; Google (main), Discord and GitHub sign-ins are identities of it.
// Signing in with a provider while already signed in links it to the same person instead of making a second one.
import { randomUUID } from 'node:crypto';

/** profile: { provider, subject, name, email, emailVerified, avatar }. */
const adminByEmail = (adminEmails, p) => Boolean(p.provider === 'google' && p.emailVerified && p.email && adminEmails.includes(p.email.toLowerCase()));
const cleanName = (n) => (typeof n === 'string' && n.trim() ? n.trim().slice(0, 80) : '新成員');
const cleanAvatar = (a) => (typeof a === 'string' && a.startsWith('https://') ? a : null);

export class IdentityTakenError extends Error {
  constructor() { super('這個帳號已經連到另一位成員'); }
}

export function createMemoryAccounts({ adminEmails = [] } = {}) {
  const accounts = new Map(), identities = new Map();
  const key = (p, s) => `${p}:${s}`;
  const view = (a) => a && { id: a.id, name: a.name, isAdmin: a.isAdmin, email: a.email, providers: [...identities.values()].filter((i) => i.accountId === a.id).map((i) => i.provider) };
  return {
    accounts,
    async signIn(p, linkTo = null) {
      const found = identities.get(key(p.provider, p.subject));
      if (found && linkTo && found.accountId !== linkTo) throw new IdentityTakenError();
      let id = found?.accountId ?? linkTo;
      if (!id) { id = randomUUID(); accounts.set(id, { id, name: cleanName(p.name), email: p.email ?? null, isAdmin: false }); }
      if (!found) {
        if ([...identities.values()].some((i) => i.accountId === id && i.provider === p.provider)) throw new IdentityTakenError();
        identities.set(key(p.provider, p.subject), { accountId: id, provider: p.provider, subject: p.subject });
      }
      if (adminByEmail(adminEmails, p)) accounts.get(id).isAdmin = true;
      return view(accounts.get(id));
    },
    async account(id) { return view(accounts.get(id)) ?? null; },
    async subjectOf(id, provider) { return [...identities.values()].find((i) => i.accountId === id && i.provider === provider)?.subject ?? null; },
  };
}

export function createPgAccounts(pool, { adminEmails = [] } = {}) {
  const view = async (q, id) => {
    const a = (await q.query(`select id, display_name, email, is_admin from public.web_accounts where id = $1`, [id])).rows[0];
    if (!a) return null;
    const providers = (await q.query(`select provider from public.web_identities where account_id = $1 order by provider`, [id])).rows.map((r) => r.provider);
    return { id: a.id, name: a.display_name, email: a.email, isAdmin: a.is_admin, providers };
  };
  return {
    async signIn(p, linkTo = null) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const found = (await c.query(`select account_id from public.web_identities where provider = $1 and subject = $2 for update`, [p.provider, p.subject])).rows[0];
        if (found && linkTo && found.account_id !== linkTo) throw new IdentityTakenError();
        let id = found?.account_id ?? linkTo;
        if (!id) id = (await c.query(`insert into public.web_accounts (display_name, email, avatar_url) values ($1, $2, $3) returning id`, [cleanName(p.name), p.email ?? null, cleanAvatar(p.avatar)])).rows[0].id;
        if (!found) {
          const r = await c.query(`insert into public.web_identities (account_id, provider, subject, email) values ($1, $2, $3, $4) on conflict (account_id, provider) do nothing`, [id, p.provider, p.subject, p.email ?? null]);
          if (r.rowCount !== 1) throw new IdentityTakenError();
        }
        await c.query(`update public.web_accounts set last_login_at = now(), is_admin = is_admin or $2 where id = $1`, [id, adminByEmail(adminEmails, p)]);
        const v = await view(c, id);
        await c.query('commit');
        return v;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    async account(id) { return /^[0-9a-f-]{36}$/.test(id) ? view(pool, id) : null; },
    async subjectOf(id, provider) { return (await pool.query(`select subject from public.web_identities where account_id = $1 and provider = $2`, [id, provider])).rows[0]?.subject ?? null; },
  };
}
