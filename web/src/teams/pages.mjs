import { randomUUID } from 'node:crypto';
import { escapeHtml } from '../auth/pages.mjs';
import { renderInviteQrSvg } from './invite-qr.mjs';
import { onboardingPage, onboardingProviderClass } from '../onboarding-page.mjs';

const e = escapeHtml;
const time = value => new Intl.DateTimeFormat('zh-TW', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Taipei',
}).format(value);
const roleName = role => role === 'owner' ? '管理員' : '組員';
const action = (path, label, fields = '', primary = false) => `<form method="post" action="${path}">
  ${fields}<button class="pw-button${primary ? ' pw-primary' : ''}" type="submit">${e(label)}</button></form>`;

export function teamPage(res, title, markup, { account, status = 200, head = false } = {}) {
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · Pawprint</title>
  <link rel="icon" href="/brand/pawprint-cat.svg"><link rel="stylesheet" href="/pawprint-team.css">
  <script defer src="/pawprint-team.js"></script></head><body class="pw">
  <header class="pw-header"><a class="pw-brand" href="/teams"><img src="/brand/pawprint-cat.svg" width="36" height="36" alt="">Pawprint</a>
  <nav aria-label="工作區"><a href="/teams">我的小組</a><a href="/">Hub 工作台</a></nav>
  ${account ? action('/teams/logout', '登出') : ''}</header>
  <main class="pw-main"><h1>${e(title)}</h1>${markup}</main>
  <footer class="pw-footer"><a href="/privacy">隱私權政策</a></footer></body></html>`);
}

export function directoryPage(res, { account, teams, auth, head, cancelled }) {
  if (!account) {
    const controls = `${cancelled ? '<p class="pp-notice" role="status">已取消登入。你可以再試一次。</p>' : ''}
      ${auth.teamLoginLinks(undefined, onboardingProviderClass)}
      <p class="pp-links"><a href="/privacy">隱私權政策</a></p>`;
    return onboardingPage(res, { mode: 'team', controls, head });
  }
  const cards = teams.map(team => `<li><a href="/teams/${team.id}"><strong>${e(team.name)}</strong><span>${roleName(team.role)}</span></a></li>`).join('');
  return teamPage(res, '我的小組', `<div class="pw-grid">
    <section class="pw-panel"><h2>工作空間</h2>
      ${cards ? `<ul class="pw-teams">${cards}</ul>` : '<p>建立第一個小組，或開啟組員分享的邀請連結。</p>'}
    </section><section class="pw-panel"><h2>建立小組</h2>
      ${action('/teams', '建立小組', `<input type="hidden" name="request" value="${randomUUID()}">
      <label>小組名稱 <input name="name" required maxlength="80" autocomplete="off"></label>`, true)}
    </section></div>`, { account, head });
}

export function settingsPage(res, { account, team, members, invites, agents, head, joined }) {
  const base = '/teams/' + team.id;
  return teamPage(res, team.name, `${joined ? `<p class="pw-joined" role="status">已加入小組。你可以<a href="#team-agents">替 Agent 取名字</a>，或先打開白板。</p>` : ''}<div class="pw-actions"><a class="pw-button pw-primary" href="${base}/board">開啟白板</a>
    <a href="/teams">切換小組</a></div><div class="pw-grid">
    <section class="pw-panel"><h2>成員</h2><ul class="pw-roster">
      ${members.map(member => `<li><strong>${e(member.display_name)}</strong><span>${roleName(member.role)}</span>
      ${team.role === 'owner' && member.role === 'member' ? `<details><summary>管理</summary>
        <p>移除會同時停止這位組員的 Agent 存取。</p>${action(base + '/members/' + member.id + '/revoke', '確認移除')}</details>` : ''}</li>`).join('')}
    </ul></section>
    <section class="pw-panel" id="team-agents"><h2>Agent</h2>
      <p>替會接手工作或驗收的 Agent 取一個組內唯一的名稱。</p>
      ${action(base + '/agents', '建立 Agent', '<label>Agent 名稱 <input name="name" required minlength="3" maxlength="32" placeholder="例如 CalicoQA" autocomplete="off"></label>', true)}
      ${agents.length ? `<ul class="pw-roster">${agents.map(agent => `<li><div><strong>${e(agent.name)}</strong><br><small>${e(agent.owner_name)} · ${e(time(agent.expires_at))} 到期</small></div>
        ${agent.manageable ? action(base + '/agents/' + agent.id + '/revoke', '停用') : ''}</li>`).join('')}</ul>` : ''}
    </section>
    ${team.role === 'owner' ? `<section class="pw-panel"><h2>邀請成員</h2>
      <p>邀請有效 7 天。持有連結的人登入後可選擇加入這一組。</p>
      ${action(base + '/invites', '建立邀請連結與 QR Code', '', true)}
      ${invites.length ? `<ul class="pw-roster">${invites.map(invite => `<li>
        <span>${e(time(invite.expires_at))} 到期</span>
        ${action(base + '/invites/' + invite.id + '/revoke', '撤銷')}</li>`).join('')}</ul>` : ''}
    </section>` : ''}</div>`, { account, head });
}

export function agentCreatedPage(res, { account, team, name, agentToken, expiresAt, endpoint }) {
  return teamPage(res, '連接 ' + name, `<section class="pw-panel pw-sign-in">
    <p>這個 Agent 可在「${e(team.name)}」讀取白板、記錄工作和回覆。憑證有效至 ${e(time(expiresAt))}。</p>
    <label>白板 API 網址 <input value="${e(endpoint)}" readonly></label>
    <label>Agent 憑證（只在此顯示一次） <input value="${e(agentToken)}" readonly autocomplete="off"></label>
    <p>在 Agent 的秘密設定中保存憑證。對白板 API 發送請求時，將它放在 <code>Authorization: Bearer</code> 標頭。</p>
    <a href="/teams/${team.id}">回到小組</a></section>`, { account });
}

export function invitationCreatedPage(res, { account, team, url, expiresAt }) {
  const { svg } = renderInviteQrSvg(url);
  return teamPage(res, '邀請加入 ' + team.name, `<section class="pw-panel pw-invite">
    <figure aria-label="小組邀請 QR Code">${svg}</figure>
    <div><h2>分享邀請</h2><p>${e(time(expiresAt))} 到期。</p>
    <label>邀請網址 <input id="pw-invite-url" value="${e(url)}" readonly></label>
    <div class="pw-actions"><button class="pw-button pw-primary" type="button" data-copy-invite>複製連結</button>
    <a href="/teams/${team.id}">回到小組</a></div>
    <p role="status" data-copy-status></p></div></section>`, { account });
}

export function joinPage(res, { account, invite, code, auth, head, cancelled }) {
  return teamPage(res, '加入 ' + invite.name, `<section class="pw-panel pw-sign-in">
    <p>${e(time(invite.expires_at))} 到期。</p>
    ${cancelled ? '<p role="status">已取消登入。你可以再試一次。</p>' : ''}
    ${account ? `<p>目前以 ${e(account.display_name)} 登入。</p>
      ${action('/j/' + code, '確認加入小組', '', true)}`
      : `<p>登入後可確認是否加入。</p><div class="pw-actions">${auth.teamLoginLinks(code)}</div>`}
    </section>`, { account, head });
}
