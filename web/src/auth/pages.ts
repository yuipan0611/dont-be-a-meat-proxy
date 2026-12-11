import { PLATFORMS, deviceSetupContent } from '../../../client/device-access.mjs';
import { PROVIDER_NAMES } from './providers.ts';
import { brandIcon, discordSetting, navigation as workspaceNavigation } from '../pm/pages.ts';
import { csp } from '../assets.mjs';

const accountCsp = csp + ' https://discord.com https://github.com https://accounts.google.com';

export const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

export const loginLinks = (providers, returnTo = '', linkClass: (index: number) => string = () => 'button') => [...providers.keys()].map((provider, index) =>
  `<a class="${linkClass(index)}" href="/auth/login/${provider}${returnTo ? '?returnTo=' + encodeURIComponent(returnTo) : ''}">使用 ${PROVIDER_NAMES[provider]} 登入</a>`).join('');

const button = (label, style = 'button') => `<button type="submit" class="${style}">${label}</button>`;
const form = (target, fields, label, style?) => `<form method="post" action="${target}">${fields}${button(label, style)}</form>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
const nav = '<nav class="account-actions" aria-label="帳號導覽"><a href="/">返回總覽</a><a href="/auth/settings">帳號設定</a><a href="/auth/devices">裝置 token</a></nav>';

export function page(res, status, title, body, navigation = nav) {
  // Browsers can apply form-action to the OAuth provider redirect after an account form POST.
  res.setHeader('Content-Security-Policy', accountCsp);
  // Keep Origin on native form POSTs and keep invitation paths out of Referer.
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · nekonode</title>${brandIcon}<link rel="stylesheet" href="/pm.css"><script defer src="/pm.js"></script><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/tech.css"></head>
<body>${navigation === nav ? workspaceNavigation('/auth/settings', { logout: true }) : ''}<main><section class="login account-page">${navigation}<h1>${title}</h1>${body}</section></main></body></html>`);
}

export function errorPage(res, status, message, providers) {
  const navigation = status === 401 ? '<a href="/">返回工作台</a>' : nav;
  return page(res, status, '無法完成操作', `<p role="alert">${escapeHtml(message)}</p>${
    status === 401 ? `<div class="account-actions">${loginLinks(providers)}</div>` : ''}`, navigation);
}

export function invitePage(res, code, group, providers) {
  page(res, 200, '接受邀請', `<p>你受邀加入 <strong>${escapeHtml(group)}</strong>。請選擇登入方式。</p>
    <div class="account-actions">${[...providers.keys()].map(provider =>
      form('/invite/' + code, hidden('provider', provider), `使用 ${PROVIDER_NAMES[provider]} 加入`)).join('')}</div>`,
    '<a href="/">返回工作台</a>');
}

export function settingsPage(res, member, methods, providers, notice, preference) {
  const logins = Object.entries(PROVIDER_NAMES).map(([provider, name]) => {
    const method = methods.find(link => link.provider === provider);
    if (!method && !providers.has(provider)) return '';
    const hint = method?.display_hint ? `（${escapeHtml(method.display_hint)}）` : '';
    const action = method
      ? methods.length > 1 ? form('/auth/unlink/' + provider, '', '解除綁定', 'secondary') : ''
      : form('/auth/link/' + provider, '', '綁定 ' + name, 'secondary');
    return `<li class="account-row"><span><strong>${name}</strong>　${method ? '已綁定' + hint : '尚未綁定'}</span>${action}</li>`;
  }).join('');
  page(res, 200, '帳號設定', `<p>${escapeHtml(member.display_name)}</p>
    ${notice ? `<p class="notice" role="status">${notice}</p>` : ''}
    <ul class="account-list">${logins}</ul>
    ${discordSetting(preference ?? { linked: methods.some(method => method.provider === 'discord'), enabled: false })}
    ${member.role === 'owner' ? '<p><a href="/auth/invites">管理邀請連結</a></p>' : ''}`);
}

export function invitesPage(res, invites) {
  const rows = invites.map(({ id, display_name, expires_at }) =>
    `<li class="account-row"><span>${escapeHtml(display_name ?? '未指定姓名')} · ${escapeHtml(formatDate(expires_at))}</span>
    ${form('/auth/invites/revoke', hidden('inviteId', id), '撤銷', 'secondary')}</li>`).join('');
  page(res, 200, '邀請連結', form('/auth/invites', `
    <label>對方的顯示名稱 <input name="name" maxlength="80" autocomplete="off"></label>
    <label>有效時數 <input name="hours" type="number" min="1" max="720" value="72" required></label>`, '建立邀請') +
    (rows ? `<h2>有效邀請</h2><ul class="account-list">${rows}</ul>` : '<p class="muted">目前沒有有效邀請。</p>'));
}

const formatDate = date => new Date(date).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) + '（台北時間）';

export function createdInvitePage(res, url, expiry) {
  page(res, 201, '邀請已建立', `<p role="status">這個連結只顯示一次。請私下交給受邀組員。</p>
    <label>邀請網址 <input readonly aria-label="邀請網址" value="${escapeHtml(url)}"></label>
    <p>有效期限 ${escapeHtml(formatDate(expiry))}</p><a href="/auth/invites">返回邀請列表</a>`);
}

export function devicesPage(res, devices) {
  const options = PLATFORMS.map(p => `<option value="${p}">${({ macos: 'macOS', windows: 'Windows', linux: 'Linux' })[p]}</option>`).join('');
  const rows = devices.map(({ label, platform, token_id, status }) => `
    <li class="account-row"><span><strong>${escapeHtml(label)}</strong><br>${platform} · <code>${escapeHtml(token_id)}</code></span>
    ${status === 'active' ? form('/auth/devices/revoke', hidden('tokenId', token_id), '撤銷', 'secondary') : '<span>待撤銷</span>'}</li>`).join('');
  page(res, 200, '裝置 token', form('/auth/devices/issue', `
    <label>平台 <select name="platform">${options}</select></label>
    <label>裝置名稱 <input name="label" maxlength="40" autocomplete="off"></label>`, '發放 token') +
    (rows ? `<h2>我的裝置</h2><ul class="account-list">${rows}</ul>` : '<p class="muted">目前沒有已發放的裝置 token。</p>'));
}

export function deviceIssuedPage(res, setup) {
  const text = deviceSetupContent(setup);
  page(res, 201, '裝置 token 已發放', `
    <p><strong>${escapeHtml(text.heading)}</strong></p>
    <p>${escapeHtml(text.platformLine)}<br>${escapeHtml(text.agentLine)}</p>
    <p>${escapeHtml(text.instructions)}</p><pre><code>${escapeHtml(text.installer)}</code></pre>
    <p>${escapeHtml(text.tokenLabel)}<code>${escapeHtml(text.token)}</code>${escapeHtml(text.tokenHint)}</p>
    <p>${escapeHtml(text.tokenIdLine)}</p><p>${escapeHtml(text.retention)}</p>
    <a href="/auth/devices">返回裝置列表</a>`);
}
