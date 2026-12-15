import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { escapeHtml } from '../auth/pages.ts';
import { renderInviteQrSvg } from './invite-qr.ts';
import { onboardingPage, onboardingProviderClass } from '../onboarding-page.ts';
import { csp } from '../assets.ts';
import {
  renderAgentConnect, renderTeamAgents, renderTeamHome, renderTeamInvite, renderTeamJoin, renderTeamOnboardingHead,
} from '../team-onboarding.ts';

const e = escapeHtml;
const time = value => new Intl.DateTimeFormat('zh-TW', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Taipei',
}).format(value);
const roleName = role => role === 'owner' ? '管理員' : '組員';
const action = (path, label, fields = '', primary = false) => `<form method="post" action="${path}">
  ${fields}<button class="pw-button${primary ? ' pw-primary' : ''}" type="submit">${e(label)}</button></form>`;

const teamStyles = '<link rel="stylesheet" href="/pawprint-team.css">';
const nav = account => `<a href="/teams?view=all">我的小組</a>
  ${account ? action('/teams/logout', '登出') : ''}`;

function teamDocument(res, title, content, { assets, bodyClass, status = 200, head = false, embedded = false }) {
  res.setHeader('Referrer-Policy', 'strict-origin');
  if (embedded) res.setHeader('Content-Security-Policy', csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · Nekonode</title>
  <link rel="icon" href="/brand/nekonode-avatar.png">${assets}</head><body class="${bodyClass}">
  ${content}
  ${embedded ? '' : '<footer class="pw-footer"><a href="/privacy">隱私權政策</a></footer>'}</body></html>`);
}

function workspaceHeader(account) {
  return `<header class="pw-header"><div class="pw-header-inner">
    <a class="pw-brand" href="/teams?view=all"><img src="/brand/nekonode-avatar.png" width="40" height="40" alt="">Nekonode</a>
    ${account ? `<nav aria-label="帳號"><span class="pw-account-name">${e(account.display_name)}</span>${action('/teams/logout', '登出')}</nav>` : ''}
  </div></header>`;
}

export function teamPage(res, title, markup, { account, status, head }: { account?: any; status?: number; head?: boolean } = {}) {
  const content = `${workspaceHeader(account)}
  <main class="pw-main"><h1>${e(title)}</h1>${markup}</main>`;
  return teamDocument(res, title, content, { assets: teamStyles, bodyClass: 'pw', status, head });
}

function teamOnboardingPage(res, title, content, head = false, status = 200) {
  return teamDocument(res, title, content, { assets: teamStyles + renderTeamOnboardingHead(), bodyClass: 'pp-page', head, status });
}

const LINK_STATUS = Object.freeze({
  linked: '已連結。之後用這個方式登入，也會進到同一個帳號；Discord 的 yui貓也認得你了。',
  already: '這個登入方式本來就連結在你的帳號上。',
  in_use: '這個登入方式已經是另一個帳號，而且那個帳號已經有小組或邀請，所以沒有合併。請用那個方式登入後先離開小組，或請 Yui 協助。',
  same_provider: '你的帳號本來就是用這個服務登入，同一個服務只能有一個帳號。',
  provider_taken: '你已經連結了這個服務的另一個帳號。要換的話，先解除再連結。',
  expired: '登入已到期，請重新登入後再連結。',
});

function identitiesPanel({ identities, auth, linkStatus, unlinked }) {
  const providers = auth.teamProviders?.() ?? [];
  const nameOf = provider => providers.find(p => p.provider === provider)?.name ?? provider;
  const have = new Set(identities.map(i => i.provider));
  const rows = identities.map(i => `<li><span>${e(nameOf(i.provider))}</span>
    ${i.primary_login ? '<span>主要登入</span>' : action('/teams/unlink', '解除連結', `<input type="hidden" name="provider" value="${e(i.provider)}">`)}</li>`).join('');
  const links = providers.filter(p => !have.has(p.provider))
    .map(p => `<a class="pw-button" href="/auth/team-login/${e(p.provider)}?link=1">連結 ${e(p.name)}</a>`).join('');
  const message = linkStatus && LINK_STATUS[linkStatus] ? `<p role="status">${e(LINK_STATUS[linkStatus])}</p>` : '';
  return `<section class="pw-panel"><h2>登入方式</h2>
      <p>同一個人用不同方式登入，連結後都算同一個帳號。組長要在 Discord 用 /link-team，請先連結 Discord。</p>
      ${message}${unlinked ? '<p role="status">已解除連結。</p>' : ''}
      ${rows ? `<ul class="pw-roster">${rows}</ul>` : ''}
      ${links ? `<p class="pp-links">${links}</p>` : ''}
    </section>`;
}

export function directoryPage(res, { account, teams, auth, head, cancelled, renamed, returnTo = '', identities = [], linkStatus = null, unlinked = false }) {
  if (!account) {
    const controls = `${cancelled ? '<p class="pp-notice" role="status">已取消登入。你可以再試一次。</p>' : ''}
      ${auth.teamLoginLinks(undefined, onboardingProviderClass, returnTo)}
      <p class="pp-links"><a href="/privacy">隱私權政策</a></p>`;
    return onboardingPage(res, { mode: 'team', controls, head });
  }
  const cards = teams.map(team => `<li class="pw-team-card">
    <a class="pw-card-art" href="/teams/${team.id}/board" tabindex="-1" aria-hidden="true"><i></i><i></i><i></i></a>
    <div class="pw-card-body">
      <div class="pw-card-title"><h2>${e(team.name)}</h2><span class="pw-role">${roleName(team.role)}</span></div>
      <div class="pw-card-actions">
        <a class="pw-button pw-primary" href="/teams/${team.id}/board" aria-label="開啟白板 · ${e(team.name)}">開啟白板 <span aria-hidden="true">↗</span></a>
        <a class="pw-button" href="/teams/${team.id}?view=members" aria-label="成員與邀請 · ${e(team.name)}">成員與邀請</a>
      </div>
    </div>
  </li>`).join('');
  return teamDocument(res, '我的小組', `${workspaceHeader(account)}
    <main class="pw-main pw-dashboard">
    <header class="pw-dashboard-heading">
      <h1>我的小組</h1>
      <p>${cards ? '開啟小組白板，和隊友接著做。' : '建立一個小組開始共編，或開啟隊友傳給你的邀請連結。'}</p>
    </header>
    ${cards ? `<ul class="pw-team-grid" aria-label="小組白板">${cards}</ul>` : ''}
    <details class="pw-section pw-create"${cards ? '' : ' open'}><summary><span aria-hidden="true">＋</span>建立小組</summary>
      ${action('/teams', '建立小組', `<input type="hidden" name="request" value="${randomUUID()}">
      <label>小組名稱 <input name="name" required maxlength="80" autocomplete="off" placeholder="例如：產品設計組"></label>`, true)}
    </details>
    <details class="pw-section pw-account"${renamed || linkStatus || unlinked ? ' open' : ''}><summary>帳號與登入方式</summary>
    <section class="pw-panel"><h2>你的名字</h2>
      <p>組員在成員名單和白板上看到的名字。</p>
      ${renamed ? '<p role="status">已更新名字。</p>' : ''}
      ${action('/teams/name', '儲存名字', `<label>名字 <input name="name" required maxlength="40" autocomplete="nickname" value="${e(account.display_name)}"></label>`)}
    </section>${identitiesPanel({ identities, auth, linkStatus, unlinked })}</details></main>`,
    { assets: teamStyles, bodyClass: 'pw', head });
}

interface MemberView {
  account: { display_name: string } | null;
  team: { id: string; name: string; member_id?: string; role?: string };
  members?: { id: string; display_name: string; role: string }[];
  invites?: { id: string; expires_at: Date }[];
  invitation?: { url: string; expiresAt: Date } | null;
  head: boolean;
  embedded: boolean;
  status?: number;
  error?: string;
}

export function membersPage(res: ServerResponse, { account, team, members = [], invites = [], invitation = null, head, embedded, status = 200, error = '' }: MemberView) {
  const base = '/teams/' + team.id;
  const query = '?view=members' + (embedded ? '&amp;embed=1' : '');
  const made = invitation ? `<section class="pw-member-block pw-new-invite" aria-labelledby="pw-new-invite-title">
    <h2 id="pw-new-invite-title">邀請已建立</h2>
    <p>有效至 ${e(time(invitation.expiresAt))}。隊友登入並確認加入後，才會出現在成員名單。</p>
    <div class="pw-invite-output">
      <figure aria-label="邀請 QR Code">${renderInviteQrSvg(invitation.url).svg}</figure>
      <div class="pw-invite-link" data-pt-copy-field="invite">
        <label for="pt-invite-url">邀請連結</label>
        <textarea id="pt-invite-url" class="pt-readonly" rows="2" readonly spellcheck="false">${e(invitation.url)}</textarea>
        <div class="pw-copy-controls"><button class="pw-button pw-primary" type="button" data-pt-copy="pt-invite-url" hidden>複製邀請連結</button></div>
        <p class="pt-copy-hint"></p>
      </div>
    </div>
  </section>` : '';
  const roster = members.map(member => `<li>
    <span class="pw-member-avatar" aria-hidden="true">${e(Array.from(member.display_name.trim())[0] || '・')}</span>
    <strong>${e(member.display_name)}${member.id === team.member_id ? ' <small>你</small>' : ''}</strong>
    <span class="pw-role">${roleName(member.role)}</span>
  </li>`).join('');
  const tools = team.role === 'owner' ? `<section class="pw-member-block" aria-labelledby="pw-invite-title">
    <h2 id="pw-invite-title">邀請隊友</h2>
    <p>分享連結或 QR Code，邀請有效 7 天。</p>
    ${action(base + '/invites' + query, '建立邀請連結與 QR Code', '', true)}
    ${invites.length ? `<details class="pw-section"><summary>有效邀請（${invites.length}）</summary><ul class="pw-roster">
      ${invites.map(invite => `<li><span>${e(time(invite.expires_at))} 到期</span>
        ${action(base + '/invites/' + invite.id + '/revoke' + query, '撤銷')}</li>`).join('')}
    </ul></details>` : ''}
  </section>` : '';
  const content = `${embedded ? '' : workspaceHeader(account)}
    <main class="pw-main pw-members pt-team">
    ${embedded ? '' : `<a class="pw-back" href="${base}/board">← 回到共編白板</a><h1>成員與邀請</h1>`}
    <p class="pw-member-team">${e(team.name)}</p>
    ${error ? `<p role="alert">${e(error)}</p>${status === 401 ? '<a class="pw-button pw-primary" href="/teams?view=all" target="_top">重新登入</a>' : ''}` : `${made}
    <section class="pw-member-block" aria-labelledby="pw-member-title">
      <h2 id="pw-member-title">小組成員 <span class="pw-role">${members.length} 人</span></h2>
      <ul class="pw-member-list">${roster}</ul>
    </section>${tools}`}
    </main>`;
  return teamDocument(res, '成員與邀請', content, { assets: teamStyles + '<script src="/team-onboarding.js" defer></script>', bodyClass: embedded ? 'pw pw-embedded' : 'pw', head, embedded, status });
}

export function settingsPage(res, { account, team, members, invites, head, joined }) {
  const base = '/teams/' + team.id;
  const isOwner = team.role === 'owner';
  const ownerControls = isOwner ? `<h3>邀請成員</h3>
      <p>邀請有效 7 天。持有連結的人登入後可選擇加入這一組。</p>
      ${action(base + '/invites', '建立邀請連結與 QR Code', '', true)}
      ${invites.length ? `<ul class="pw-roster">${invites.map(invite => `<li>
        <span>${e(time(invite.expires_at))} 到期</span>
        ${action(base + '/invites/' + invite.id + '/revoke', '撤銷')}</li>`).join('')}</ul>` : ''}` : '';
  return teamOnboardingPage(res, team.name, renderTeamHome({
    team,
    members: members.map(member => ({
      name: member.display_name,
      roleText: roleName(member.role),
      isYou: member.id === team.member_id,
      managementHtml: isOwner && member.role === 'member' ? `<details><summary>管理</summary>
        <p>移除會同時停止這位組員的 Agent 存取。</p>${action(base + '/members/' + member.id + '/revoke', '確認移除')}</details>` : '',
    })),
    agentsHref: base + '/agents',
    boardHref: base + '/board',
    switchTeamHref: '/teams?view=all',
    ownerControls,
    justJoined: joined,
    nav: nav(account),
  }), head);
}

export function agentSettingsPage(res, { account, team, agents, head, status = 200, value = '', error = '' }) {
  const base = '/teams/' + team.id;
  const isOwner = team.role === 'owner';
  return teamOnboardingPage(res, 'AI 助手', renderTeamAgents({
    team,
    backHref: base,
    boardHref: base + '/board',
    agents: agents.map(agent => ({
      name: agent.name,
      ownerName: agent.owner_name,
      mine: !isOwner && agent.manageable,
      status: new Date(agent.expires_at).getTime() <= Date.now() ? 'expired' : 'active',
      expiresText: time(agent.expires_at),
      managementHtml: agent.manageable ? action(base + '/agents/' + agent.id + '/revoke', '停用') : '',
    })),
    agentForm: { action: base + '/agents', value, error },
    nav: nav(account),
  }), head, status);
}

export function agentCreatedPage(res, { account, team, name, agentToken, expiresAt, endpoint }) {
  const base = '/teams/' + team.id;
  return teamOnboardingPage(res, '連接 ' + name, renderAgentConnect({
    team, agent: { name }, apiUrl: endpoint, token: agentToken, expiresText: time(expiresAt),
    backHref: base + '/agents', boardHref: base + '/board', nav: nav(account),
  }));
}

export function invitationCreatedPage(res, { account, team, url, expiresAt }) {
  const { svg } = renderInviteQrSvg(url);
  return teamOnboardingPage(res, '邀請加入 ' + team.name, renderTeamInvite({
    team: { name: team.name, expiresText: time(expiresAt) }, qrHtml: svg, inviteUrl: url,
    backHref: '/teams/' + team.id, nav: nav(account),
  }));
}

export function joinPage(res, { account, invite, code, auth, head, cancelled }) {
  const notice = cancelled ? '<p role="status">已取消登入。你可以再試一次。</p>' : '';
  return teamOnboardingPage(res, '加入 ' + invite.name, renderTeamJoin({
    team: { name: invite.name, expiresText: time(invite.expires_at) },
    account: account ? { name: account.display_name } : null,
    loginControls: account ? '' : notice + auth.teamLoginLinks(code, onboardingProviderClass),
    joinControls: account ? notice + action('/j/' + code, '確認加入小組', '', true) : '',
    nav: nav(account),
  }), head);
}
