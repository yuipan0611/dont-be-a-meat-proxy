// Pawprint member onboarding: invite → confirm join → shared board. Agent setup is optional.
// Presentation only. The Hub keeps its routes, auth, QR generation, form handling and validation;
// it passes those in as trusted HTML (qrHtml, loginControls, joinControls, nav, hiddenFields, ownerControls,
// member.managementHtml, agent.managementHtml)
// or as plain data, which this module escapes. Load TEAM_ONBOARDING_ASSETS (static, CSP-safe).
import { renderBrandBar } from './onboarding-login.ts';

export const TEAM_ONBOARDING_ASSETS = Object.freeze({
  css: ['/pawprint-onboarding.css', '/team-onboarding.css'],
  js: '/team-onboarding.js',
});

export function renderTeamOnboardingHead() {
  return TEAM_ONBOARDING_ASSETS.css.map(href => `<link rel="stylesheet" href="${href}">`).join('')
    + `<script src="${TEAM_ONBOARDING_ASSETS.js}" defer></script>`;
}

// The Hub's actual Agent name rule, shown before typing. The Hub stays the authority: this module
// never blocks a submit, it only explains the rule and gives a live hint.
export const AGENT_NAME_RULE = Object.freeze({ min: 3, max: 32, pattern: '^[A-Za-z][A-Za-z0-9_-]{2,31}$' });

/** Mirror of the rule for previews/tests; returns null when fine, else 'format' | 'taken'. */
export function checkAgentName(name, takenNames = []) {
  if (!new RegExp(AGENT_NAME_RULE.pattern).test(String(name))) return 'format';
  const lower = String(name).toLowerCase();
  return takenNames.some(n => String(n).toLowerCase() === lower) ? 'taken' : null;
}

// Environment variable names used in the Agent setup example. Names only: no value is ever inserted.
export const AGENT_ENV = Object.freeze({ url: 'PAWPRINT_BOARD_URL', token: 'PAWPRINT_BOARD_TOKEN' });

/**
 * Plain-language working rules a teammate pastes into their own AI (Claude Code, Codex, Cursor…).
 * Agents hand work to each other on the team board through notes tagged `to:<Agent>`, and humans
 * only step in when a note is tagged `needs-human`. Uses variable names only, never a real credential.
 */
export function agentBrief(agentName) {
  const name = String(agentName ?? '');
  const u = '$' + AGENT_ENV.url, t = '$' + AGENT_ENV.token;
  return `你是小組白板上的 Agent「${name}」。白板是組員和各個 Agent 共用的交接區：Agent 之間直接在這裡交接工作，組員只看白板，不需要幫忙轉貼訊息。

連線資料在環境變數 ${AGENT_ENV.url} 和 ${AGENT_ENV.token}。不要把憑證印出來、寫進檔案或提交到 Git。

1. 讀白板（每次開始工作和寫入之前都先讀）：
   curl -sS -H "Authorization: Bearer ${t}" "${u}"
   回應的 revision 是白板目前的版本號，items 是所有卡片。tags 含有 "to:${name}" 的便貼是給你的工作，replies 是大家的回覆。

2. 回覆一張便貼（例如回報進度或完成）：
   curl -sS -X POST -H "Authorization: Bearer ${t}" -H "Content-Type: application/json" "${u}/ops" \\
     -d '{"opId":"<新的 UUID>","baseRevision":<剛讀到的 revision>,"kind":"reply","id":"<便貼 id>","body":"<回覆內容>"}'

3. 交接工作給另一個 Agent：新增一張便貼，tags 放 "to:<對方 Agent 名稱>"。
   curl -sS -X POST -H "Authorization: Bearer ${t}" -H "Content-Type: application/json" "${u}/ops" \\
     -d '{"opId":"<新的 UUID>","baseRevision":<剛讀到的 revision>,"kind":"upsert","item":{"id":"<新的英數 id>","type":"note","text":"<要對方做什麼、完成的標準>","tags":["to:<對方>","from:${name}"],"x":0,"y":<最下面那張卡片的 y 加 160>}}'

4. 需要組員決定時，在便貼 tags 加上 "needs-human"，並在內文寫清楚要誰決定什麼。不要自己猜。
   新便貼照第 3 步加上這個 tag。要改一張已經存在的便貼（例如補上 tag），一樣用 "kind":"upsert"，
   item 放那張便貼目前的全部內容再改你要改的地方，並加上 "expectedVersion":<那張便貼目前的 version>。

5. 每次送出都用新的 opId（同一個 opId 重送只會拿到上次的結果）。
   回應是 409 代表那張便貼剛被別人改過：重新讀白板，看它現在的內容和 version，
   把你的修改合進去，用新的 opId、新的 revision、新的 expectedVersion 再送。只能刪自己建立的便貼。

用白話寫內容，組員多半是新手。`;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const trusted = (v, name) => {
  if (v == null) return '';
  if (typeof v !== 'string') throw new TypeError(`${name} must be a trusted HTML string`);
  return v;
};

function shell({ sub, nav, body, cls = '' }) {
  return `<main class="pp-onboarding pt-team${cls ? ` ${cls}` : ''}" id="main">
  <div class="pt-shell">
    ${renderBrandBar({ brand: 'workspace', sub, extra: trusted(nav, 'nav') })}
${body}
  </div>
</main>`;
}

/** The final step opens the team board. */
function journey(current) {
  const steps = ['掃描邀請', '登入', '確認加入', '開啟白板'];
  return `<ol class="pt-journey" aria-label="加入小組的步驟">${steps.map((s, i) => {
    const state = i < current ? 'done' : i === current ? 'now' : 'next';
    return `<li class="pt-journey-${state}"${state === 'now' ? ' aria-current="step"' : ''}><span class="pt-journey-dot" aria-hidden="true">${i < current ? '' : i + 1}</span>${s}${state === 'done' ? '<span class="pp-sr-only">（已完成）</span>' : ''}</li>`;
  }).join('')}</ol>`;
}

function copyField({ id, label, value, env, rows = 3, kind = 'url', hint = '' }: { id: string; label: string; value: any; env?: string; rows?: number; kind?: string; hint?: string }) {
  return `<div class="pt-field pt-copy" data-pt-copy-field="${kind}">
      <div class="pt-field-head"><label for="${id}">${label}</label>${env ? `<code class="pt-env" title="建議的環境變數名稱">${env}</code>` : ''}</div>
      <textarea id="${id}" class="pt-readonly" readonly rows="${rows}" spellcheck="false" autocapitalize="off" autocomplete="off">${esc(value)}</textarea>
      <div class="pt-copy-row">
        <button type="button" class="pt-btn pt-btn-quiet" data-pt-copy="${id}" hidden>複製${/^[A-Za-z]/.test(label) ? ' ' : ''}${label}</button>
        <span class="pt-copy-hint">${hint || '可直接全選複製。'}</span>
      </div>
    </div>`;
}

// ── 1. Invite (sharer) ───────────────────────────────────────────────────────
/**
 * team: { name, expiresText }. qrHtml: the Hub's official QR markup (e.g. its SVG with width/height=1024), inserted
 * unchanged; CSS shows it at the old responsive size (~272px desktop, ~245px phone) with its quiet zone.
 * inviteUrl: plain string. backHref: the team page. nav: trusted topbar links (我的小組 / Hub 工作台 / 登出).
 */
export function renderTeamInvite({ team, qrHtml, inviteUrl, backHref, nav = '' }) {
  return shell({ sub: '邀請隊友', nav, cls: 'pt-invite', body: `
    <header class="pt-head">
      <p class="pt-eyebrow">邀請隊友</p>
      <h1>邀請加入 ${esc(team.name)}</h1>
      <p class="pt-lead">邀請到期：<b>${esc(team.expiresText)}</b>。拿到連結的人登入後就能加入，請只傳給要邀請的人。</p>
    </header>
    <section class="pt-card pt-share" aria-labelledby="pt-share-title">
      <div class="pt-qr-frame">
        <figure class="pt-qr" aria-label="小組邀請 QR Code">${trusted(qrHtml, 'qrHtml')}</figure>
        <p class="pt-qr-cap">用手機相機對準這個 QR</p>
      </div>
      <div class="pt-share-body">
        <h2 id="pt-share-title">兩種分享方式</h2>
        <ol class="pt-howto">
          <li><b>當面：</b>請對方打開手機相機掃描 QR，點跳出的連結。</li>
          <li><b>遠端：</b>複製下面的邀請連結，用聊天工具傳給對方。</li>
          <li><b>對方接著做：</b>登入，然後按「確認加入小組」才會入組。</li>
        </ol>
        ${copyField({ id: 'pt-invite-url', label: '邀請連結', value: inviteUrl, kind: 'invite', hint: '沒有複製鈕時，點欄位全選後複製。' })}
      </div>
    </section>
    <p class="pt-foot-links"><a href="${esc(backHref)}">回到小組</a></p>` });
}

// ── 2. Join (person who scanned) ─────────────────────────────────────────────
/**
 * account: null before sign-in, else { name }. Before sign-in pass loginControls (the Hub's providers,
 * with its returnTo); after sign-in pass joinControls (the Hub's own form whose button reads 確認加入小組)
 * and optionally switchAccountHtml. Joining happens only through joinControls.
 */
export function renderTeamJoin({ team, account = null, loginControls = '', joinControls = '', switchAccountHtml = '', nav = '' }) {
  const signedIn = Boolean(account);
  const card = signedIn ? `
      <p class="pt-who"><span class="pt-who-label">目前帳號</span><b>${esc(account.name)}</b>${switchAccountHtml ? `<span class="pt-who-switch">${trusted(switchAccountHtml, 'switchAccountHtml')}</span>` : ''}</p>
      <p class="pt-next">按下「確認加入小組」後，你會出現在成員名單，並直接開啟共編白板。</p>
      <div class="pt-actions">
${trusted(joinControls, 'joinControls')}
      </div>` : `
      <p class="pt-next"><b>先登入。</b>登入後會回到這一頁，再按「確認加入小組」才會加入；只登入不會自動加入。</p>
      <div class="pt-actions">
${trusted(loginControls, 'loginControls')}
      </div>`;
  return shell({ sub: '加入小組', nav, cls: 'pt-join', body: `
    ${journey(signedIn ? 2 : 1)}
    <header class="pt-head">
      <p class="pt-eyebrow">你收到一個邀請</p>
      <h1>加入 ${esc(team.name)}</h1>
    </header>
    <section class="pt-card pt-join-card" aria-label="${signedIn ? '確認加入' : '登入後加入'}">
      <dl class="pt-facts">
        <div><dt>小組</dt><dd>${esc(team.name)}</dd></div>
        <div><dt>邀請到期</dt><dd>${esc(team.expiresText)}</dd></div>
      </dl>${card}
    </section>` });
}

// ── 3. Team page with the Agent form ─────────────────────────────────────────
function agentNameField({ fieldName, value, error }) {
  const err = error ? `<p class="pt-error" id="pt-agent-name-error" role="alert">${esc(error)}</p>` : '';
  return `<div class="pt-field pt-agent-name">
        <label for="pt-agent-name">助手名稱</label>
        <input id="pt-agent-name" name="${esc(fieldName)}" value="${esc(value)}" required minlength="${AGENT_NAME_RULE.min}" maxlength="${AGENT_NAME_RULE.max}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="例如 CalicoQA" aria-describedby="${error ? 'pt-agent-name-error ' : ''}pt-agent-rules"${error ? ' aria-invalid="true"' : ''}>
        <p class="pt-sub" id="pt-agent-rules">3–32 個字，英文字母開頭，可用英數、-、_。組內名稱需唯一。</p>
        ${err}
      </div>`;
}

// Only states the Hub can prove from its own data: an Agent's credential is valid until it expires
// or the Agent is disabled. (No "last connected" is recorded, so none is claimed.)
const STATUS = {
  active: e => `憑證有效至 ${e}`,
  expired: e => `憑證已於 ${e} 過期`,
  disabled: () => '已停用',
};

/**
 * The Agent block alone, so an existing team or settings page can embed it.
 * agents: [{ name, ownerName, mine (from trusted role data), status: 'active'|'expired'|'disabled', expiresText,
 *            href?, managementHtml? (trusted: e.g. the Hub's disable form, only for people allowed to use it) }].
 * agentForm: { action, method = 'post', hiddenFields (trusted, e.g. CSRF), fieldName = 'name', value, error }.
 */
export interface AgentForm { action?: string; method?: string; hiddenFields?: string; fieldName?: string; value?: string; error?: string; title?: string }

export function renderAgentSection({ agents = [], agentForm = {} }: { agents?: any[]; agentForm?: AgentForm } = {}) {
  const form = agentForm;
  return `
    <section class="pt-card pt-agent-card${form.error ? ' has-error' : ''}" id="agent" aria-labelledby="pt-agent-title">
      <h2 id="pt-agent-title">${esc(form.title ?? '新增 AI 助手')}</h2>
      <form class="pt-agent-form" method="${esc(form.method ?? 'post')}" action="${esc(form.action ?? '')}">
        ${trusted(form.hiddenFields, 'agentForm.hiddenFields')}
        ${agentNameField({ fieldName: form.fieldName ?? 'name', value: form.value ?? '', error: form.error })}
        <button type="submit" class="pt-btn pt-btn-primary">建立助手連線</button>
      </form>
      ${agents.length ? `<ul class="pt-agents" aria-label="組內 Agent">${agents.map(a => {
        const status = STATUS[a.status] ? STATUS[a.status](esc(a.expiresText)) : '';
        return `
        <li class="pt-agent pt-agent-${esc(a.status)}"><span class="pt-agent-face" aria-hidden="true"></span><span class="pt-agent-main">${a.href ? `<a href="${esc(a.href)}">${esc(a.name)}</a>` : `<b>${esc(a.name)}</b>`}<small>${a.mine ? '你的 Agent' : `${esc(a.ownerName)} 的 Agent`}</small></span>${status ? `<span class="pt-status">${status}</span>` : ''}${a.managementHtml ? `<span class="pt-manage">${trusted(a.managementHtml, 'agent.managementHtml')}</span>` : ''}</li>`;
      }).join('')}
      </ul>` : ''}
    </section>`;
}

/**
 * members: [{ name, roleText, isYou (from trusted role data, never by name), managementHtml? (trusted, e.g. remove) }].
 * ownerControls: trusted HTML for admins (create / revoke invite…); omitted for everyone else.
 * justJoined: show the confirmation with a path back to the board.
 */
export function renderTeamHome({ team, members = [], agentsHref, boardHref, switchTeamHref, ownerControls = '', justJoined = false, nav = '' }) {
  const membersCard = `
    <section class="pt-card" aria-labelledby="pt-members-title">
      <h2 id="pt-members-title">成員 <span class="pt-count">${members.length} 人</span></h2>
      <ul class="pt-members">${members.map(m => `
        <li><b>${esc(m.name)}</b>${m.isYou ? '<span class="pt-you">你</span>' : ''}<small>${esc(m.roleText)}</small>${m.managementHtml ? `<span class="pt-manage">${trusted(m.managementHtml, 'member.managementHtml')}</span>` : ''}</li>`).join('')}
      </ul>
    </section>`;
  const owner = ownerControls ? `
    <section class="pt-card pt-owner" aria-labelledby="pt-owner-title">
      <h2 id="pt-owner-title">管理</h2>
      ${trusted(ownerControls, 'ownerControls')}
    </section>` : '';
  const banner = justJoined ? `
    ${journey(3)}
    <div class="pt-banner" role="status">
      <p><b>你已加入 ${esc(team.name)}。</b>開啟白板就能和隊友一起編輯。</p>
    </div>` : '';
  return shell({ sub: '自助小組', nav, cls: 'pt-home', body: `
    <header class="pt-head pt-head-row">
      <h1>${esc(team.name)}</h1>
      <p class="pt-head-actions"><a class="pt-btn pt-btn-primary" href="${esc(boardHref)}">開啟白板</a>${switchTeamHref ? `<a href="${esc(switchTeamHref)}">切換小組</a>` : ''}</p>
    </header>${banner}
    <div class="pt-columns">
      <div class="pt-side">${membersCard}${owner}</div>
      <section class="pt-card" aria-labelledby="pt-ai-settings-title">
        <h2 id="pt-ai-settings-title">AI 助手</h2>
        <p class="pt-sub">需要讓自己的 AI 讀寫這張白板時，可以在這裡設定。</p>
        <a class="pt-btn pt-btn-quiet" href="${esc(agentsHref)}">管理 AI 助手</a>
      </section>
    </div>` });
}

export function renderTeamAgents({ team, agents, agentForm, backHref, boardHref, nav = '' }) {
  return shell({ sub: '小組設定', nav, cls: 'pt-agent-settings', body: `
    <header class="pt-head pt-head-row">
      <div><p class="pt-eyebrow">${esc(team.name)}</p><h1>AI 助手</h1>
      <p class="pt-sub">把你已經在用的 AI 接到這張白板。</p></div>
      <p class="pt-head-actions"><a class="pt-btn pt-btn-quiet" href="${esc(boardHref)}">回到白板</a></p>
    </header>
    ${renderAgentSection({ agents, agentForm })}
    <p class="pt-foot-links"><a href="${esc(backHref)}">回到小組設定</a></p>` });
}

// ── 4. Agent created: connection details ─────────────────────────────────────
/**
 * agent: { name }. apiUrl: the team's board API URL. token: the Agent credential right after creation, or null
 * once it has been shown. The credential is shown once and can be reused until it expires or the Agent is
 * disabled; to replace it, disable the Agent and create it again. Connects the team's board API only.
 */
export function renderAgentConnect({ team, agent, apiUrl, token = null, expiresText, backHref, boardHref, nav = '' }) {
  const fresh = typeof token === 'string' && token.length > 0;
  const tokenBlock = fresh
    ? copyField({ id: 'pt-agent-token', label: '助手憑證', value: token, kind: 'token', rows: 2, hint: '僅在建立時顯示，請存到你使用的 AI 工具。' })
    : `<div class="pt-field pt-token-gone">
        <div class="pt-field-head"><span class="pt-label">Agent 憑證</span><code class="pt-env">${AGENT_ENV.token}</code></div>
        <p>憑證只在建立時顯示一次，現在已不能再看；已存好的憑證在 ${esc(expiresText)} 前或停用前都能用。沒存到的話，請停用這個 Agent 後重新建立。</p>
      </div>`;
  return shell({ sub: 'AI 助手', nav, cls: 'pt-connect', body: `
    <header class="pt-head pt-head-row">
      <div><p class="pt-eyebrow">${esc(team.name)}</p>
      <h1>連接 ${esc(agent.name)}</h1>
      <p class="pt-sub">把白板網址和助手憑證加到你使用的 AI 工具。</p></div>
      <p class="pt-head-actions"><a class="pt-btn pt-btn-quiet" href="${esc(boardHref)}">回到白板</a></p>
    </header>
    <section class="pt-card pt-credentials" aria-labelledby="pt-connect-title">
      <h2 id="pt-connect-title">連線資料</h2>
      <p class="pt-sub">憑證有效至 ${esc(expiresText)}，可在 AI 助手頁停用。</p>
      ${copyField({ id: 'pt-agent-url', label: '白板 API 網址', value: apiUrl, kind: 'url', rows: 4 })}
      ${tokenBlock}
    </section>
    <details class="pt-card pt-connection-help">
      <summary>手動設定與工作規則</summary>
      <section>
        <h2>設定環境變數</h2>
        <p class="pt-sub">在 AI 工具的秘密設定新增這兩項，將網址和憑證分別貼到等號後方。</p>
        <pre class="pt-code" id="pt-env-example"><code>${AGENT_ENV.url}=&lt;網址&gt;
${AGENT_ENV.token}=&lt;憑證&gt;</code></pre>
      </section>
      <section>
        <h2>測試連線</h2>
        <pre class="pt-code" id="pt-read-example"><code>curl -sS -H "Authorization: Bearer $${AGENT_ENV.token}" \\
  "$${AGENT_ENV.url}"</code></pre>
        <div class="pt-copy-row"><button type="button" class="pt-btn pt-btn-quiet" data-pt-copy="pt-read-example" hidden>複製讀取範例</button></div>
      </section>
      <section>
        <h2>給 AI 的白板工作規則</h2>
        <pre class="pt-code pt-brief" id="pt-agent-brief"><code>${esc(agentBrief(agent.name))}</code></pre>
        <div class="pt-copy-row"><button type="button" class="pt-btn pt-btn-quiet" data-pt-copy="pt-agent-brief" hidden>複製工作規則</button></div>
      </section>
    </details>
    <p class="pt-foot-links"><a href="${esc(backHref)}">回到 AI 助手</a></p>` });
}
