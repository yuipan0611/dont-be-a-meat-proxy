import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PLATFORMS } from '../../../client/device-access.mts';
import { createProviders, PROVIDER_NAMES } from './providers.ts';
import { AccountError } from './store.ts';
import { validInviteCode } from '../teams/store.ts';
import { teamDestination } from '../teams/navigation.ts';
import { boardPath } from '../git-board-page.ts';
import {
  createdInvitePage, deviceIssuedPage, devicesPage, errorPage, escapeHtml, invitePage, invitesPage, loginLinks, page,
  settingsPage,
} from './pages.ts';

const digest = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const OAUTH_AGE = 300;
const SESSION_AGE = 4 * 3600;
const maxFlows = 500;
const maxSessions = 500;
const signIn = () => new AccountError(401, '請先登入；若資格已撤銷請聯絡負責人');
const invalidInvite = () => new AccountError(403, '這個邀請連結已失效。請向組長取得新的連結。');
const busy = () => new AccountError(429, '操作次數過多，請稍後重試。');

function redirect(res, location, status = 302, cookies?) {
  if (cookies) res.setHeader('Set-Cookie', cookies);
  res.writeHead(status, { Location: location });
  res.end();
}

export async function readForm(req, maxBytes = 4096) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new AccountError(415, '請透過工作台送出表單。');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBytes) {
      req.resume();
      throw new AccountError(413, '表單內容太長。');
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

export function createAuth({ accounts, devices, groupId, origin, providerConfig, fetchImpl, now, demo, pm, teams }) {
  const providers = createProviders({ config: providerConfig, origin, fetchImpl, now });
  const flows = new Map();
  const sessions = new Map();
  const limits = new Map();
  const cookie = (name, value, age) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${demo ? '' : '; Secure'}`;
  const cookies = req => Object.fromEntries((req.headers.cookie ?? '').split(';').map(s => s.trim().split('=')));
  const sessionKey = req => digest(cookies(req).hub_session ?? '');
  const teamToken = req => digest(cookies(req).pawprint_session ?? '');
  const clearTeamCookie = () => cookie('pawprint_session', '', 0);
  const noMethod = () => new AccountError(405, '此操作需要正確的請求方法。');
  const noRoute = () => new AccountError(404, '找不到此頁面。');
  const ownerOnly = member => {
    if (member.role !== 'owner') throw new AccountError(403, '只有組長可以管理邀請。');
  };

  function prune() {
    const time = now();
    for (const cache of [flows, sessions, limits]) {
      for (const [key, value] of cache) if (value.expires <= time) cache.delete(key);
    }
  }
  function rate(member, key, max) {
    const id = member.member_id + ':' + key;
    const limit = limits.get(id);
    if (!limit) {
      if (limits.size >= 2000) throw busy();
      limits.set(id, { count: 1, expires: now() + 600_000 });
    } else {
      if (limit.count >= max) throw busy();
      limit.count++;
    }
  }
  async function session(req) {
    if (demo) return { member_id: 'demo-member', display_name: '示範使用者', group_id: groupId };
    const key = sessionKey(req);
    const s = sessions.get(key);
    if (!s || s.expires <= now() || s.groupId !== groupId) return null;
    const member = await accounts.session(s);
    if (!member || member.group_id !== s.groupId) {
      sessions.delete(key);
      return null;
    }
    return member;
  }
  async function requireMember(req) {
    if (demo) throw signIn();
    const member = await session(req);
    if (!member) throw signIn();
    return member;
  }

  function begin(res, provider, context = {}) {
    const adapter = providers.get(provider);
    if (demo) return redirect(res, '/');
    if (!adapter) throw noRoute();
    if (flows.size >= maxFlows) throw busy();
    const state = random();
    const flow = { provider, expires: now() + OAUTH_AGE * 1000, ...context,
      ...(adapter.pkce ? { verifier: random() } : {}),
      ...(adapter.oidc ? { nonce: random() } : {}),
    };
    flows.set(digest(state), flow);
    redirect(res, adapter.authorizeUrl({ state, ...flow }), 302, cookie('hub_oauth', state, OAUTH_AGE));
  }

  async function callback(req, res, provider, params) {
    const adapter = providers.get(provider);
    const state = params.get('state'), code = params.get('code'), issuer = params.get('iss');
    const key = state && digest(state);
    const flow = key && flows.get(key);
    if (!flow || flow.expires <= now() || !adapter || flow.provider !== provider || cookies(req).hub_oauth !== state ||
      (issuer !== null && !adapter.issuers.includes(issuer))) throw new AccountError(400, '登入已失效，請重新登入。');
    flows.delete(key);
    res.setHeader('Set-Cookie', cookie('hub_oauth', '', 0));
    if (params.has('error') && flow.teamReturnTo) {
      if (flow.teamDestination === '/try?save=1') return redirect(res, '/try?save=1&cancelled=1');
      const back = flow.teamReturnTo.startsWith('/j/') ? flow.teamReturnTo : '/teams';
      return redirect(res, back + '?cancelled=1' + (flow.teamDestination ? '&returnTo=' + encodeURIComponent(flow.teamDestination) : ''));
    }
    if (params.has('error')) return redirect(res, flow.linkSession ? '/auth/settings?changed=cancelled' :
      '/login?login=cancelled' + (flow.returnTo ? '&returnTo=' + encodeURIComponent(flow.returnTo) : ''));
    if (!code) {
      if (flow.teamDestination === '/try?save=1') return redirect(res, '/try?save=1&error=1');
      throw new AccountError(400, '登入已失效，請重新登入。');
    }

    // Linking requires the exact browser session that initiated the operation.
    if (flow.linkSession && (sessionKey(req) !== flow.linkSession || !await session(req))) throw signIn();
    if (!flow.linkSession && !flow.teamReturnTo && !sessions.has(sessionKey(req)) && sessions.size >= maxSessions) throw busy();
    let identity;
    try {
      const token = await adapter.exchange({ code, verifier: flow.verifier });
      identity = await adapter.identity(token, flow);
    } catch {
      if (flow.teamDestination === '/try?save=1') return redirect(res, '/try?save=1&error=1');
      throw new AccountError(502, `${PROVIDER_NAMES[provider]} 身分無法確認，請稍後重試。`);
    }
    if (flow.teamLink) {
      // Linking another sign-in to the account of the exact /teams session that started it.
      if (teamToken(req) !== flow.teamLink) return redirect(res, '/teams?link=expired');
      const status = await teams.linkIdentity(flow.teamLink, provider, identity.subject);
      return redirect(res, '/teams?link=' + encodeURIComponent(status));
    }
    if (flow.teamReturnTo) {
      const sid = random();
      await teams.startSession(provider, identity, digest(sid), teamToken(req));
      const target = flow.teamReturnTo === '/teams'
        ? flow.teamDestination || '/teams?view=all'
        : flow.teamReturnTo;
      return redirect(res, target, 302, [cookie('pawprint_session', sid, SESSION_AGE), cookie('hub_oauth', '', 0)]);
    }
    if (flow.linkSession) {
      const member = await requireMember(req);
      await accounts.link(member, provider, identity);
      return redirect(res, '/auth/settings?changed=linked');
    }
    const member = flow.inviteHash
      ? await accounts.acceptInvite(flow.inviteHash, provider, identity)
      : await accounts.login(provider, identity.subject);
    if (!member || member.group_id !== groupId) {
      throw new AccountError(403, '你需要這一組的邀請連結，或先登入工作台再綁定此帳號。');
    }
    const sid = random();
    sessions.delete(sessionKey(req));
    sessions.set(digest(sid), { memberId: member.member_id, groupId, provider, identityId: member.identity_id,
      expires: now() + SESSION_AGE * 1000 });
    return redirect(res, flow.returnTo || '/', 302, [cookie('hub_session', sid, SESSION_AGE), cookie('hub_oauth', '', 0)]);
  }

  async function route(req, res, url) {
    const path = url.pathname, isPost = req.method === 'POST';
    if (isPost && req.headers.origin !== origin) throw new AccountError(403, '來源無效。');
    if (isPost && !path.startsWith('/invite/') && path !== '/auth/logout') {
      rate(await requireMember(req), 'account-write', 60);
    }
    const teamLogin = /^\/auth\/team-login\/([a-z]+)$/.exec(path);
    if (teamLogin) {
      if (isPost) throw noMethod();
      if (!teams) throw noRoute();
      if (url.searchParams.get('link') === '1') {
        const current = teamToken(req);
        if (!cookies(req).pawprint_session || !await teams.session(current)) return redirect(res, '/teams?link=expired');
        return begin(res, teamLogin[1], { teamReturnTo: '/teams', teamLink: current });
      }
      const code = url.searchParams.get('join');
      if (code !== null && (!validInviteCode(code) || !await teams.inviteInfo(code))) throw invalidInvite();
      return begin(res, teamLogin[1], {
        teamReturnTo: code ? '/j/' + code : '/teams',
        teamDestination: code ? '' : teamDestination(url.searchParams.get('returnTo')),
      });
    }
    const oauth = path.match(/^\/auth\/(login|callback|link|unlink)(?:\/([a-z]+))?$/);
    if (oauth) {
      const [, action, named] = oauth;
      const provider = named ?? 'discord';
      if (['login', 'callback'].includes(action)) {
        if (isPost) throw noMethod();
        return action === 'login' ? begin(res, provider, { returnTo: boardPath(url.searchParams.get('returnTo')) }) : callback(req, res, provider, url.searchParams);
      }
      if (!isPost) throw noMethod();
      if (!named || !Object.hasOwn(PROVIDER_NAMES, provider)) throw noRoute();
      const member = await requireMember(req);
      if (action === 'link') return begin(res, provider, { linkSession: sessionKey(req) });
      const removedCurrent = await accounts.unlink(member, provider);
      if (removedCurrent) {
        sessions.delete(sessionKey(req));
        return redirect(res, '/', 303, cookie('hub_session', '', 0));
      }
      return redirect(res, '/auth/settings?changed=unlinked', 303);
    }
    if (path.startsWith('/invite/')) {
      const code = path.slice('/invite/'.length);
      if (demo || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw invalidInvite();
      const inviteHash = digest(code);
      const group = await accounts.invitePage(inviteHash);
      if (!isPost) return invitePage(res, code, group, providers);
      rate({ member_id: inviteHash }, 'invite-oauth', 20);
      return begin(res, (await readForm(req)).get('provider'), { inviteHash });
    }
    if (path === '/auth/logout') {
      if (!isPost) throw noMethod();
      sessions.delete(sessionKey(req));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookie('hub_session', '', 0) });
      return res.end('{"ok":true}');
    }
    const member = await requireMember(req);
    if (path === '/auth/settings' && !isPost) {
      const notices = new Map([['linked', '登入方式已綁定。'], ['unlinked', '登入方式已解除。'], ['cancelled', '你已取消綁定。']]);
      return settingsPage(res, member, await accounts.ownLogins(member.member_id), providers, notices.get(url.searchParams.get('changed')),
        pm ? await pm.notificationPreference(member) : null);
    }
    if (path === '/auth/invites' || path === '/auth/invites/revoke') {
      ownerOnly(member);
      if (!isPost) {
        if (path !== '/auth/invites') throw noMethod();
        return invitesPage(res, await accounts.listInvites());
      }
      const form = await readForm(req);
      if (path.endsWith('/revoke')) {
        const id = form.get('inviteId') ?? '';
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw invalidInvite();
        await accounts.revokeInvite(member, id);
        return redirect(res, '/auth/invites', 303);
      }
      rate(member, 'invite', 20);
      const name = form.get('name')?.trim() || null;
      const hours = Number(form.get('hours') ?? '72');
      if ((name && (Array.from(name).length > 80 || /[\x00-\x1f\x7f]/.test(name))) ||
          !Number.isInteger(hours) || hours < 1 || hours > 720) {
        throw new AccountError(400, '請確認姓名最多 80 字，有效期介於 1 至 720 小時。');
      }
      const code = random();
      const invite = await accounts.createInvite(member, { tokenHash: digest(code), displayName: name, hours });
      return createdInvitePage(res, origin + '/invite/' + code, invite.expires_at);
    }
    if (path === '/auth/devices' && !isPost) return devicesPage(res, await accounts.listDevices(member.member_id));
    if (path === '/auth/devices/issue' || path === '/auth/devices/revoke') {
      if (!isPost) throw noMethod();
      if (!devices) throw noRoute();
      const form = await readForm(req);
      const shared = { member: { memberId: member.member_id, groupId, displayName: member.display_name },
        requestId: 'web_' + randomUUID(), actorId: `${member.provider}:${member.subject}` };
      if (path.endsWith('/issue')) {
        const platform = form.get('platform');
        if (!PLATFORMS.includes(platform)) throw new AccountError(400, '請選擇支援的裝置平台。');
        rate(member, 'issue', 5);
        const label = form.get('label')?.replace(/[\x00-\x1f\x7f]/g, ' ');
        const result = await devices.connect({ ...shared, label, platform });
        if (!result.ok) throw new AccountError(503, result.text);
        return deviceIssuedPage(res, result.setup);
      }
      const tokenId = form.get('tokenId') ?? '';
      if (!/^tok_[a-z0-9]{8,32}$/.test(tokenId)) throw new AccountError(400, '無效的 token ID。');
      rate(member, 'revoke', 15);
      const result = await devices.revoke({ ...shared, tokenId });
      if (result.missing) throw new AccountError(404, result.text);
      return page(res, result.ok ? 200 : 202, result.ok ? '裝置 token 已撤銷' : '裝置 token 待撤銷',
        `<p role="status">${escapeHtml(result.text.replace('要重新接上請再打 /connect。', '可在裝置 token 頁發放新 token。'))}</p>
         <a href="/auth/devices">返回裝置列表</a>`);
    }
    throw noRoute();
  }

  return {
    teamToken, clearTeamCookie,
    teamProviders: () => [...providers.keys()].map(provider => ({ provider, name: PROVIDER_NAMES[provider] })),
    teamLoginLinks: (code, linkClass: (index: number) => string = () => 'pw-button pw-primary', returnTo = '', language: 'zh-Hant' | 'en' = 'zh-Hant') => {
      const query = code ? '?join=' + encodeURIComponent(code) : returnTo ? '?returnTo=' + encodeURIComponent(returnTo) : '';
      return [...providers.keys()].map((provider, index) =>
        `<a class="${linkClass(index)}" href="/auth/team-login/${provider}${query}">${language === 'en' ? `Continue with ${PROVIDER_NAMES[provider]}` : `使用 ${PROVIDER_NAMES[provider]} 登入`}</a>`).join('');
    },
    loginLinks: (returnTo, linkClass) => loginLinks(providers, boardPath(returnTo), linkClass), session, prune, rate,
    async handle(req, res, url) {
      try { await route(req, res, url); }
      catch (error) {
        if (error instanceof AccountError) return errorPage(res, error.status, error.message, providers);
        // Database/provider errors may contain credentials and request details.
        return errorPage(res, 503, '資料暫時無法取得，請稍後重試。', providers);
      }
    },
  };
}
