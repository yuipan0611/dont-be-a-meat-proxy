import { randomUUID } from 'node:crypto';
import { taipeiTime } from '../../../project-management/notify-format.mjs';
import { decisionLabels } from '../../../project-management/decision-action.mjs';
import { taskStatuses } from '../../../project-management/task.mjs';
import { workReportSourceLinks } from '../../public/pages.js';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const e = escapeHtml;
const css = '/pm.css';
const brand = '<a class="pm-brand" href="/"><span class="pm-mark"><img src="/brand/nekonode-round-face.svg" alt="" width="28" height="20"></span>nekonode</a>';
const icon = '<link rel="icon" type="image/svg+xml" href="/brand/nekonode-app-icon.svg">';
const views = [
  ['/', '總覽'], ['/chat', '聊天'], ['/tasks', '任務'], ['/decisions', '決策'], ['/status', '專案助理'],
  ['/notifications', '通知'], ['/architecture', '架構白板'], ['/auth/settings', '帳號設定'],
];

export function navigation(current, { logout = false, forAgents = false } = {}) {
  const links = views.map(([href, label]) => `<a href="${href}"${current === href ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<header class="pm-header"><div class="pm-header-inner">${brand}
    <nav class="pm-nav" aria-label="主要導覽">${links}</nav>
    ${forAgents ? '<a class="agent-entry" id="agent-entry" href="/for-agents">For Agents</a>' : ''}
    ${logout ? '<form class="pm-logout" data-pm-form data-next="/login" method="post" action="/auth/logout"><button class="pm-button pm-secondary" type="submit">登出</button></form>' : ''}
  </div></header>`;
}

export function html(res, title, body, { status = 200, head = false, current, publicPage = false } = {}) {
  const header = publicPage ? `<header class="pm-header"><div class="pm-header-inner">${brand}</div></header>` : navigation(current, { logout: true });
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · nekonode</title>
    ${icon}<link rel="stylesheet" href="${css}"><script defer src="/pm.js"></script></head>
    <body class="pm"><a class="pm-skip" href="#pm-main">跳到主要內容</a>${header}
    <main id="pm-main" class="pm-main">${body}</main>
    <footer class="pm-footer"><span>nekonode</span><a href="/privacy">隱私權政策</a></footer></body></html>`);
}

export function loginPage(res, oauthLinks, { cancelled, head } = {}) {
  html(res, '登入', `<div class="pm-sign-in"><section class="pm-sign-in-copy">
    <h1>nekonode</h1>
    <p>nekonode 是邀請制的專案協作工作台。專案成員可以探索系統架構和唯讀原始碼、查看工作回報，並接續其他成員的交接。</p>
    <p>登入後可管理任務、查看交接、處理決策，以及向專案助理查詢進度。</p>
    </section><section class="pm-panel pm-sign-in-panel"><h2>成員登入</h2>
    <p>使用已綁定的帳號登入。Google 登入使用帳號識別碼確認你的成員身分。</p>
    ${cancelled ? '<p role="status">你已取消登入。準備好後可以再試一次。</p>' : ''}
    <div class="pm-oauth">${oauthLinks}</div>
    <details class="pm-invite"><summary>有邀請連結？</summary><form id="pm-invite-form">
      <label>邀請網址<input type="url" name="invite" required autocomplete="off"></label>
      <button type="submit" class="pm-button pm-secondary">開啟邀請</button><p class="pm-message" role="status"></p>
    </form></details><a href="/privacy">隱私權政策</a></section></div>`, { publicPage: true, head });
}

const statusLabels = { todo: '待辦', doing: '進行中', blocked: '阻塞', done: '完成' };
const date = value => value && Number.isFinite(Date.parse(value)) ? taipeiTime(value) : '時間未記錄';
const hidden = (key, value) => `<input type="hidden" name="${key}" value="${e(value)}">`;
const operation = () => hidden('operation', randomUUID());
const submit = (label, secondary = false, attrs = '') => `<button type="submit" class="pm-button${secondary ? ' pm-secondary' : ''}" ${attrs}>${e(label)}</button>`;
const form = (action, fields, { next, className = '', answer = false } = {}) => `<form method="post" action="${action}" data-pm-form
  ${next ? `data-next="${next}"` : ''} ${answer ? 'data-answer="true"' : ''} class="${className}">
  ${fields}<p class="pm-message" role="status" aria-live="polite"></p></form>`;
const blank = text => `<p class="pm-empty">${e(text)}</p>`;
const card = (title, rows, empty, all) => `<section class="pm-panel"><div class="pm-panel-title"><h2>${e(title)}</h2>${all ?? ''}</div>
  ${rows.length ? `<ul class="pm-list">${rows.join('')}</ul>` : blank(empty)}</section>`;
const taskLink = t => `<li><a href="/tasks#task-${e(t.id)}">${e(t.title)}</a>
  <span class="pm-pill ${e(t.status)}">${statusLabels[t.status]}</span></li>`;
const handoffLink = i => `<li><div><a href="/items/${e(i.id)}">${e(i.subject)}</a><small>${e(i.author)} · ${e(date(i.createdAt))}</small></div><span class="pm-id">#${e(i.id)}</span></li>`;
const decisionLink = d => `<li><div><a href="/decisions#decision-${e(d.draft_mail_id)}">${e(d.subject)}</a>
  <small>${e(date(d.created_at))}</small></div><span class="pm-id">#${e(d.draft_mail_id)}</span></li>`;

export function dashboard(res, member, view, head) {
  html(res, '總覽', `<div class="pm-heading"><div><h1>總覽</h1><p>${e(view.project)}</p></div>
    <a class="pm-button pm-secondary" href="/notifications">通知 <span class="pm-count">${view.unread}</span></a></div>
    <section class="pm-project-intro"><div><h2>${e(view.description)}</h2><p>${e(member.display_name)}</p></div>
    <a class="pm-button" href="/tasks#new-task">建立任務</a></section>
    ${view.mailAvailable ? '' : '<p role="status" class="pm-warning">Mail 暫時無法連線，顯示最近一次取得的紀錄。</p>'}
    <div class="pm-grid">
      ${card('我的待辦', view.mine.map(taskLink), '目前沒有待辦。', '<a href="/tasks">所有任務</a>')}
      ${card('等我確認的決策', view.decisions.map(decisionLink), '目前沒有等待你確認的決策。', '<a href="/decisions">所有決策</a>')}
      ${card('最近交接', view.handoffs.map(handoffLink), '目前沒有交接紀錄。')}
      ${card('進行中的任務', view.inProgress.map(taskLink), '目前沒有進行中的任務。')}
      ${card('其他組員的最近活動', view.recent.map(handoffLink), '目前沒有活動。')}
    </div>`, { current: '/', head });
}

function statusOptions(selected) {
  return taskStatuses.map(s => `<option value="${s}"${s === selected ? ' selected' : ''}>${statusLabels[s]}</option>`).join('');
}
function memberOptions(members, selected) {
  return members.map(m => `<option value="${e(m.id)}"${m.id === selected ? ' selected' : ''}>${e(m.display_name)}</option>`).join('');
}

export function tasksPage(res, member, view, head) {
  const { tasks, members, pending, status, assignee, issueEnabled, issueReason } = view;
  const rows = tasks.map(t => `<article id="task-${e(t.id)}" class="pm-panel pm-task">
    <div class="pm-panel-title"><h2>${e(t.title)}</h2><span class="pm-pill ${e(t.status)}">${statusLabels[t.status]}</span></div>
    <p class="pm-metadata"><a href="/items/${e(t.mail_id)}">Mail #${e(t.mail_id)}</a> · ${e(date(t.updated_at))}</p>
    ${t.issue_url ? `<p><a href="${e(t.issue_url)}" rel="noreferrer noopener">查看 GitHub Issue</a></p>` : ''}
    ${t.body ? `<p class="pm-original">${e(t.body)}</p>` : ''}
    ${form('/api/pm/tasks/' + e(t.id), operation() + hidden('expectedMail', t.mail_id) +
      `<div class="pm-fields"><label>狀態<select name="status">${statusOptions(t.status)}</select></label>
      <label>指派給<select name="assignee"><option value="">未指派</option>${memberOptions(members, t.assignee_id)}</select></label>
      ${submit('儲存任務', true)}</div>`)}
    ${!t.assignee_id ? form('/api/pm/tasks/' + e(t.id), operation() + hidden('expectedMail', t.mail_id) + hidden('claim', '1') + submit('認領任務', true)) : ''}
  </article>`).join('');
  const retries = pending.length ? card('待完成的操作', pending.map(p => `<li><div>${e(p.title)}
    <small>${p.issue_state === 'creating' ? '等待組長核對 GitHub Issue' : '尚未收到保存收據'}</small></div>
    ${p.issue_state === 'creating' ? '' : form('/api/pm/tasks/retry', hidden('operation', p.id) + submit('重試', true))}</li>`),
  '') : '';
  html(res, '任務', `<div class="pm-heading"><h1>任務</h1><a class="pm-button" href="#new-task">建立任務</a></div>
    <div class="pm-split"><div><form method="get" action="/tasks" class="pm-panel pm-fields pm-filter">
      <label>篩選狀態<select name="status"><option value="">全部狀態</option>${statusOptions(status)}</select></label>
      <label>篩選組員<select name="assignee"><option value="">所有組員</option>${memberOptions(members, assignee)}</select></label>
      ${submit('套用篩選', true)}</form><div class="pm-stack">${retries}${rows || blank('這個條件下沒有任務。')}</div></div>
    <section class="pm-panel" id="new-task"><h2>建立任務</h2>
    ${form('/api/pm/tasks', operation() + `<label>任務標題<input name="title" required maxlength="120"></label>
      <label>任務內容<textarea name="body" rows="4" maxlength="3000"></textarea></label>
      <label>指派給<select name="assignee"><option value="">未指派</option>${memberOptions(members)}</select></label>
      <label class="pm-checkbox"><input type="checkbox" name="github" value="1" ${issueEnabled ? '' : 'disabled aria-describedby="issue-reason"'}>同步建立 GitHub Issue</label>
      ${issueReason ? `<small id="issue-reason">${e(issueReason)}</small>` : ''}${submit('送出任務')}`,
    { next: '/tasks', className: 'pm-stack' })}</section></div>`, { current: '/tasks', head });
}

const actions = [['confirmed', '確認決策'], ['rejected', '拒絕決策'], ['withdrawn', '撤回草稿']];

export function decisionsPage(res, view, head) {
  const rows = view.decisions.map(d => `<article class="pm-panel pm-task" id="decision-${e(d.draft_mail_id)}">
    <div class="pm-panel-title"><h2>${e(d.subject)}</h2><span class="pm-pill ${e(d.status)}">${decisionLabels[d.status] ?? '草稿'}</span></div>
    <p class="pm-metadata"><a href="/items/${e(d.draft_mail_id)}">草稿 Mail #${e(d.draft_mail_id)}</a> · ${e(date(d.created_at))}</p>
    <p class="pm-original">${e(d.text || d.summary)}</p>
    ${d.confirmed_at ? `<p class="pm-metadata">處理者 ${e(d.confirmed_by_name)} · ${e(date(d.confirmed_at))}
      ${d.mail_message_id ? ` · <a href="/items/${e(d.mail_message_id)}">寫回 Mail #${e(d.mail_message_id)}</a>` : ''}</p>` : ''}
    ${d.status === 'draft' && view.canDecide ? form('/api/pm/decisions/' + e(d.draft_mail_id),
      (d.pendingStatus ? '<p>請重試原本尚未取得 Mail 收據的操作。</p>' : '') +
      `<div class="pm-button-row">${actions.filter(([status]) => !d.pendingStatus || status === d.pendingStatus)
        .map(([status, label]) => submit(label, status !== 'confirmed', `name="status" value="${status}"`)).join('')}</div>`) : ''}
  </article>`).join('');
  html(res, '決策', `<div class="pm-heading"><h1>決策</h1><a class="pm-button" href="#new-decision">新增決策草稿</a></div>
    <div class="pm-split"><div class="pm-stack">${rows || blank('目前沒有決策。')}</div>
    <section class="pm-panel" id="new-decision"><h2>新增決策草稿</h2>
    ${form('/api/pm/decisions', operation() + `<label>決策標題<input name="title" required maxlength="120"></label>
      <label>決策內容<textarea name="body" rows="5" required maxlength="3000"></textarea></label>${submit('送出草稿')}`,
    { next: '/decisions', className: 'pm-stack' })}</section></div>`, { current: '/decisions', head });
}

export function assistantPage(res, head) {
  html(res, '專案助理', `<div class="pm-heading"><h1>專案助理</h1></div><section class="pm-panel pm-answer">
    <p>查詢本組的交接與決策。每則回答會附上 Mail 編號及台北時間。</p>
    ${form('/api/pm/status', `<label>你的問題<textarea name="question" rows="4" maxlength="2000" required placeholder="最近有哪些交接？"></textarea></label>
    ${submit('送出問題')}`, { answer: true, className: 'pm-stack' })}
  </section>`, { current: '/status', head });
}

const notificationLabels = { handoff: '新交接', decision: '等你確認', task: '指派給你' };
export function notificationsPage(res, list, head) {
  html(res, '通知', `<div class="pm-heading"><h1>通知</h1><a href="/auth/settings">通知設定</a></div>
    ${card('未讀通知', list.map(n => `<li><div><span class="pm-tag">${notificationLabels[n.type]}</span>
      <a href="${e(n.href)}">${e(n.subject)}</a><small>Mail #${e(n.mailId)} · ${e(date(n.createdAt))}</small></div>
      ${form('/api/pm/notifications/read', hidden('key', n.key) + submit('標為已讀', true))}</li>`),
    '目前沒有未讀通知。')}`, { current: '/notifications', head });
}

export function itemPage(res, item, head) {
  if (!item) return html(res, '找不到 Mail 紀錄', '<h1>找不到 Mail 紀錄</h1><p><a href="/">返回總覽</a></p>', { status: 404, head });
  const sources = workReportSourceLinks(item.symbols);
  const unmatched = item.unmatchedComponents ?? [];
  html(res, item.subject, `<article class="pm-panel"><p class="pm-tag">Mail #${e(item.id)}</p>
    <h1>${e(item.subject)}</h1><p class="pm-metadata">${e(item.author)} · ${e(date(item.createdAt))}</p>
    ${unmatched.length ? `<p class="pm-original">未對應元件：${e(unmatched.join('、'))}</p>` : ''}
    <div class="pm-original">${e(item.text)}</div>
    ${sources.length ? `<h2>相關程式</h2><ul>${sources.map(({ href, symbolId }) =>
      `<li><a href="${e(href)}">${e(symbolId)}</a></li>`).join('')}</ul>` : ''}
    ${item.links?.map(url => `<p><a href="${e(url)}" rel="noopener noreferrer">${e(url)}</a></p>`).join('') ?? ''}</article>`, { head });
}

export function discordSetting(preference) {
  if (!preference) return '';
  return `<h2>通知管道</h2>${preference.linked ?
    '<p>Discord 私訊目前' + (preference.enabled ? '已開啟。' : '已關閉。') + '</p>' +
      form('/api/pm/discord-dm', hidden('enabled', preference.enabled ? '0' : '1') +
        submit(preference.enabled ? '關閉 Discord 私訊通知' : '也用 Discord 私訊通知', true)) :
      '<p class="muted">你可以在網頁查看通知。綁定 Discord 後，可選擇加收私訊。</p>'}`;
}

export const boardBrand = brand;
export const brandIcon = icon;

// L-14 聊天頁：獨立、像聊天 App 的版面（不套用工作台的大頁首），可加到手機主畫面（PWA）。
// 內容全部由 /chat.js 依 /api/pm/chat* 繪製；demo 模式改用瀏覽器內的假資料，方便展示與截圖。
export function chatPage(res, { head = false, demo = false } = {}) {
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<title>聊天 · nekonode</title>${icon}
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#f5f2ec" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#18191c" media="(prefers-color-scheme: dark)">
<link rel="apple-touch-icon" href="/brand/nekonode-discord-512.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="nekonode">
<link rel="stylesheet" href="/chat.css"><script type="module" src="/chat.js"></script></head>
<body class="chat-body"${demo ? ' data-demo="1"' : ''}>
<div class="chat-app" id="chat-app" data-view="list">
  <section class="chat-pane chat-list" aria-labelledby="chat-title">
    <header class="chat-bar">
      <a class="chat-home" href="/" aria-label="回到工作台"><img src="/brand/nekonode-round-face.svg" alt="" width="30" height="22"></a>
      <h1 id="chat-title">聊天</h1>
      <span class="chat-me" id="chat-me"></span>
    </header>
    <p class="chat-banner" id="chat-banner" role="status" hidden></p>
    <ul class="chat-rows" id="chat-conversations" aria-label="對話清單"><li class="chat-loading">正在讀取對話…</li></ul>
  </section>
  <section class="chat-pane chat-thread" aria-labelledby="chat-peer-name">
    <header class="chat-bar chat-thread-bar">
      <button class="chat-back" id="chat-back" type="button" aria-label="返回聊天清單"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <img class="chat-avatar is-small" id="chat-peer-cat" alt="" width="36" height="36" hidden>
      <div class="chat-peer"><strong id="chat-peer-name">選一個對話</strong><small id="chat-peer-sub"></small></div>
    </header>
    <div class="chat-scroll" id="chat-scroll"><ol class="chat-messages" id="chat-messages" aria-live="polite"></ol></div>
    <button class="chat-jump" id="chat-jump" type="button" hidden>有新訊息 ↓</button>
    <form class="chat-composer" id="chat-composer" autocomplete="off" hidden>
      <textarea id="chat-input" rows="1" maxlength="2000" placeholder="輸入訊息" aria-label="輸入訊息" enterkeyhint="send"></textarea>
      <button class="chat-send" id="chat-send" type="submit" aria-label="送出" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg></button>
    </form>
  </section>
</div>
<noscript><p class="chat-noscript">聊天需要開啟 JavaScript。</p></noscript>
</body></html>`);
}
