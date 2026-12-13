import { randomUUID } from 'node:crypto';
import { escapeHtml } from '../auth/pages.ts';
import { renderInviteQrSvg } from './invite-qr.ts';
import { onboardingPage, onboardingProviderClass } from '../onboarding-page.ts';
import {
  renderAgentConnect, renderTeamHome, renderTeamInvite, renderTeamJoin, renderTeamOnboardingHead,
} from '../team-onboarding.ts';

const e = escapeHtml;
const time = value => new Intl.DateTimeFormat('zh-TW', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Taipei',
}).format(value);
const roleName = role => role === 'owner' ? '管理員' : '組員';
const action = (path, label, fields = '', primary = false) => `<form method="post" action="${path}">
  ${fields}<button class="pw-button${primary ? ' pw-primary' : ''}" type="submit">${e(label)}</button></form>`;

const teamStyles = '<link rel="stylesheet" href="/pawprint-team.css">';
const nav = account => `<a href="/teams?view=all">我的小組</a><a href="/">Hub 工作台</a>
  ${account ? action('/teams/logout', '登出') : ''}`;

function teamDocument(res, title, content, { assets, bodyClass, status = 200, head = false }) {
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · Pawprint</title>
  <link rel="icon" href="/brand/pawprint-cat.svg">${assets}</head><body class="${bodyClass}">
  ${content}
  <footer class="pw-footer"><a href="/privacy">隱私權政策</a></footer></body></html>`);
}

export function teamPage(res, title, markup, { account, status, head }: { account?: any; status?: number; head?: boolean } = {}) {
  const content = `<header class="pw-header"><a class="pw-brand" href="/teams"><img src="/brand/pawprint-cat.svg" width="42" height="42" alt="">Pawprint Board</a>
  <nav aria-label="工作區"><a href="/">Hub 工作台</a>${account ? action('/teams/logout', '登出') : ''}</nav></header>
  <main class="pw-main"><h1>${e(title)}</h1>${markup}</main>`;
  return teamDocument(res, title, content, { assets: teamStyles, bodyClass: 'pw', status, head });
}

function teamOnboardingPage(res, title, content, head = false) {
  return teamDocument(res, title, content, { assets: teamStyles + renderTeamOnboardingHead(), bodyClass: 'pp-page', head });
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
  const rows = teams.map(team => `<li>
    <a href="/teams/${team.id}/board"><strong>${e(team.name)}</strong><span>開啟白板</span></a>
    <a href="/teams/${team.id}" aria-label="${e(team.name)} 成員與邀請">${roleName(team.role)} · 設定</a>
  </li>`).join('');
  return teamPage(res, '我的小組', `
    ${rows ? `<ul class="pw-teams">${rows}</ul>` : '<p>建立小組就能開始共編。已有隊友邀請你嗎？請開啟對方分享的邀請連結。</p>'}
    <details class="pw-section"${rows ? '' : ' open'}><summary>建立小組</summary>
      ${action('/teams', '建立小組', `<input type="hidden" name="request" value="${randomUUID()}">
      <label>小組名稱 <input name="name" required maxlength="80" autocomplete="off"></label>`, true)}
    </details>
    <details class="pw-section"${renamed || linkStatus || unlinked ? ' open' : ''}><summary>帳號與登入方式</summary>
    <section class="pw-panel"><h2>你的名字</h2>
      <p>組員在成員名單和白板上看到的名字。</p>
      ${renamed ? '<p role="status">已更新名字。</p>' : ''}
      ${action('/teams/name', '儲存名字', `<label>名字 <input name="name" required maxlength="40" autocomplete="nickname" value="${e(account.display_name)}"></label>`)}
    </section>${identitiesPanel({ identities, auth, linkStatus, unlinked })}</details>`, { account, head });
}

export function settingsPage(res, { account, team, members, invites, agents, head, joined }) {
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
    agents: agents.map(agent => ({
      name: agent.name,
      ownerName: agent.owner_name,
      mine: !isOwner && agent.manageable,
      status: new Date(agent.expires_at).getTime() <= Date.now() ? 'expired' : 'active',
      expiresText: time(agent.expires_at),
      managementHtml: agent.manageable ? action(base + '/agents/' + agent.id + '/revoke', '停用') : '',
    })),
    agentForm: { action: base + '/agents', title: '替你的 Agent 取名' },
    boardHref: base + '/board',
    switchTeamHref: '/teams?view=all',
    ownerControls,
    justJoined: joined,
    nav: nav(account),
  }), head);
}

export function agentCreatedPage(res, { account, team, name, agentToken, expiresAt, endpoint }) {
  const backHref = '/teams/' + team.id;
  return teamOnboardingPage(res, '連接 ' + name, renderAgentConnect({
    team, agent: { name }, apiUrl: endpoint, token: agentToken, expiresText: time(expiresAt),
    backHref, boardHref: backHref + '/board', nav: nav(account),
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
