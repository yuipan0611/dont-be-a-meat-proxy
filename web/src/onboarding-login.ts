// Pawprint onboarding login: a server-rendered login region plus an auto-playing product tour.
//
// renderOnboardingLogin({ mode, controls }) returns the <main> region as an HTML string.
//   mode     'team' → GET /teams (Pawprint self-serve teams), 'hub' → GET /login (invite-only Hub workbench).
//   controls Trusted HTML the host server builds (OAuth links, cancelled notice, invite form, privacy link).
//            It is placed verbatim inside the login panel: never parsed, rewritten or simulated here.
//
// The host page must also load ONBOARDING_ASSETS (static, same-origin, CSP-safe: no inline script or style).
// Everything in the tour is decorative sample data; it carries no invite, token or real account.
// The only interactive control inside the tour ("確認加入小組（示範）") flips a CSS class and nothing else.

export const PRODUCT_HOME = 'https://pawprint-board.vercel.app/';

export const ONBOARDING_ASSETS = Object.freeze({
  css: '/pawprint-onboarding.css',
  js: '/pawprint-onboarding.js',
  brand: '/brand/',
});

/** <link>/<script> tags for the host page's <head>. */
export function renderOnboardingHead() {
  return `<link rel="stylesheet" href="${ONBOARDING_ASSETS.css}"><script src="${ONBOARDING_ASSETS.js}" defer></script>`;
}

const COPY = {
  team: {
    eyebrow: 'Pawprint 自助小組',
    title: '登入，開一個自己的小組',
    lead: '建立自己的小組，或從邀請連結加入隊友。登入後就能開啟共編白板。',
    aside: '<p class="pp-alt">已有 Hub 工作台帳號？<a href="/login">前往工作台登入</a></p>',
    tourNote: '',
  },
  hub: {
    eyebrow: 'Hub 工作台',
    title: '登入 Hub 工作台',
    lead: '邀請制的專案工作台：看見每個 Agent 正在做什麼，哪裡需要你決定。',
    aside: '<p class="pp-alt">工作台只開放受邀成員。收到的邀請網址可以貼在上方。</p>',
    tourNote: '<p class="pp-tour-note">想替自己的團隊開一個小組？<a href="/teams">看看 Pawprint 自助小組</a></p>',
  },
};

// Who acts in each step. The same sample team runs through all six.
const ACTORS = {
  creator: { name: '建立者', img: '/brand/black.png' },
  mate: { name: '隊友', img: '/brand/calico.png' },
  team: { name: '全組', img: '' },
  agent: { name: 'Agent', img: '' },
  human: { name: '你', img: '/brand/black.png' },
};

// Three named chapters, two steps each.
const CHAPTERS = [
  { name: '建立者開組', steps: [0, 1] },
  { name: '隊友加入', steps: [2, 3] },
  { name: '一起上工', steps: [4, 5] },
];

const STEPS = [
  { actor: 'creator', label: '建立小組', title: '建立者：開一個小組', body: '任何已登入的人都能輸入名稱、按「建立小組」。建立的人就是這一組的管理員。' },
  { actor: 'creator', label: '發黑貓 QR', title: '建立者：產生有黑貓的邀請 QR Code', body: '只有該組管理員能產生邀請。示範裡的 QR 是裝飾圖樣，不會導向任何邀請。' },
  { actor: 'mate', label: '掃碼並登入', title: '隊友：掃碼，先登入自己的帳號', body: '隊友用手機掃 QR Code，打開邀請頁，用自己的帳號登入。這時還不是成員。' },
  { actor: 'mate', label: '確認加入', title: '隊友：按「確認加入小組」才會入組', body: '登入不等於加入。隊友看清楚是哪個小組後按確認，成員才從 1 人變 2 人。你可以在畫面上試按。' },
  { actor: 'mate', label: '建立 Agent', title: '隊友：在小組頁建立並命名自己的 Agent', body: '入組後，隊友在小組頁填入 Agent 名稱（英文字母開頭，3–32 字，英數、- 或 _），按「建立 Agent」。' },
  { actor: 'team', label: '開啟白板', title: '全組：打開小組的共用白板', body: '建立者和隊友在同一張白板上看 Agent 進度、貼便貼、討論下一步。' },
];

const SCENES = [
  // 1 — creator creates the team
  `<div class="pp-win" aria-hidden="true">
    <div class="pp-win-bar"><span class="pp-dots"></span><span class="pp-win-title">pawprint ／ 新小組</span></div>
    <div class="pp-win-body pp-s1">
      <span class="pp-label">小組名稱</span>
      <span class="pp-input"><span class="pp-type">範例小組・週末黑客松</span><span class="pp-caret"></span></span>
      <span class="pp-fake-btn pp-press">建立小組</span>
      <span class="pp-chip pp-pop"><span class="pp-check"></span>已建立，你是這組的管理員</span>
    </div>
  </div>
  <span class="pp-note pp-note-yellow pp-s1-note" aria-hidden="true">成員 1 人<br>只有建立者</span>`,

  // 2 — creator (admin) generates a cat QR
  `<div class="pp-win" aria-hidden="true">
    <div class="pp-win-bar"><span class="pp-dots"></span><span class="pp-win-title">範例小組 ／ 成員</span></div>
    <div class="pp-win-body pp-s2">
      <span class="pp-member"><img src="/brand/black.png" alt="" width="40" height="40"><span><b>建立者</b><small>管理員</small></span></span>
      <span class="pp-fake-btn pp-press">產生邀請 QR Code</span>
    </div>
  </div>
  <span class="pp-qr-card pp-pop" aria-hidden="true"><img src="/brand/demo-qr.svg" alt="" width="160" height="160"><span class="pp-qr-tag">操作示範・無效 QR</span></span>`,

  // 3 — teammate scans and signs in
  `<span class="pp-qr-mini" aria-hidden="true"><img src="/brand/demo-qr.svg" alt="" width="80" height="80"><small>建立者的 QR</small></span>
  <div class="pp-phone" aria-hidden="true">
    <span class="pp-phone-notch"></span>
    <span class="pp-scan pp-out"><span class="pp-scan-frame"><img src="/brand/demo-qr.svg" alt="" width="80" height="80"><span class="pp-scan-line"></span></span><small>對準 QR Code</small></span>
    <span class="pp-sheet pp-in">
      <img src="/brand/pawprint-cat.svg" alt="" width="36" height="36">
      <b>登入 Pawprint</b>
      <small>用你自己的帳號繼續</small>
      <span class="pp-fake-btn pp-fake-btn-dark pp-press">登入</span>
    </span>
  </div>
  <span class="pp-note pp-note-yellow pp-s3-note" aria-hidden="true">已登入<br>但還不是成員</span>`,

  // 4 — teammate confirms joining (has one real, demo-only toggle)
  `<span class="pp-members" aria-hidden="true"><span class="pp-members-label">範例小組成員</span><span class="pp-members-faces"><img src="/brand/black.png" alt="" width="28" height="28"><img class="pp-joined-face" src="/brand/calico.png" alt="" width="28" height="28"></span><b class="pp-count"><span class="pp-before">1 人</span><span class="pp-after">2 人</span></b></span>
  <div class="pp-phone">
    <span class="pp-phone-notch" aria-hidden="true"></span>
    <span class="pp-sheet">
      <small class="pp-muted" aria-hidden="true">已登入・三花隊友</small>
      <b aria-hidden="true">加入「範例小組・週末黑客松」？</b>
      <span class="pp-faces" aria-hidden="true"><img src="/brand/black.png" alt="" width="28" height="28"><span class="pp-face-more">建立者邀請你</span></span>
      <button type="button" class="pp-fake-btn pp-fake-btn-accent pp-press pp-join" data-pp-join aria-pressed="false"><span class="pp-before">確認加入小組</span><span class="pp-after">已加入</span><span class="pp-sr-only">（示範，只改變畫面）</span></button>
      <span class="pp-chip pp-join-chip" aria-hidden="true"><span class="pp-check"></span>你現在是成員了</span>
    </span>
  </div>
  <span class="pp-note pp-note-pink pp-s4-note" aria-hidden="true"><span class="pp-before">確認前：<br>還不是成員</span><span class="pp-after">確認後：<br>成員 2 人</span></span>`,

  // 5 — teammate creates (and names) their agent; mirrors the Hub's "建立 Agent" form
  `<div class="pp-win" aria-hidden="true">
    <div class="pp-win-bar"><span class="pp-dots"></span><span class="pp-win-title">範例小組 ／ Agent</span></div>
    <div class="pp-win-body pp-s5">
      <span class="pp-row"><span class="pp-bot pp-bot-c"></span><span class="pp-row-name">SesameDev</span><small>建立者的 Agent</small></span>
      <span class="pp-row pp-row-new pp-pop"><span class="pp-bot"></span><span class="pp-row-name">CalicoQA</span><small>隊友的 Agent・已建立</small></span>
      <span class="pp-label">Agent 名稱</span>
      <span class="pp-form-row"><span class="pp-input"><span class="pp-type">CalicoQA</span><span class="pp-caret"></span></span><span class="pp-fake-btn pp-press">建立 Agent</span></span>
      <span class="pp-hint">英文字母開頭，3–32 字，只用英數、- 或 _</span>
    </div>
  </div>`,

  // 6 — everyone opens the shared whiteboard
  `<div class="pp-win pp-board-win" aria-hidden="true">
    <div class="pp-win-bar"><span class="pp-dots"></span><span class="pp-win-title">範例小組 ／ 共用白板</span><span class="pp-faces pp-faces-bar"><img src="/brand/black.png" alt="" width="22" height="22"><img src="/brand/calico.png" alt="" width="22" height="22"></span></div>
    <div class="pp-board">
      <span class="pp-note pp-note-yellow pp-b1">CalicoQA：寫測試</span>
      <span class="pp-note pp-note-green pp-b2">SesameDev：整理需求</span>
      <span class="pp-note pp-note-pink pp-b3">等建立者決定</span>
      <span class="pp-link pp-link-a"></span>
      <span class="pp-walker"><img src="/brand/black-walk.png" alt="" width="1664" height="192"></span>
    </div>
  </div>`,
];

// ── Feature guide (/tour): three tasks, two steps each, all on one sample worktree ──────────────
// Grounded in what the Hub ships: Git history drawn as cat-paw arms (lanes.ts), board notes that
// link to commit:<hash> (board/model.ts), handoff mail and 「需要你決定」 decision cards.

const GUIDE_TASKS = [
  { name: '建立與加入小組', desc: '開組、發黑貓 QR，隊友確認後才入組。', steps: [0, 1] },
  { name: '從 Git 找到設計版本', desc: '貓掌分支對上設計卡 V1–V3，便貼直接引用提交。', steps: [2, 3] },
  { name: 'Agent 接力與需要人確認', desc: 'Agent 互相交接，卡關時等你按核准或退回。', steps: [4, 5] },
];

// Demo commits behind the V1–V3 cards (synthetic; same hashes as the cat-paw branch scene). Order is V1 → V3.
const COMMITS = [
  { hash: 'a1c9e2f', version: 'V1', ref: 'main', by: '建立者', when: '12/02 10:14', msg: 'V1：初版登入頁', why: '先把三種登入方式放上同一頁。', files: ['web/src/login.mjs', 'web/public/login.css'] },
  { hash: '4b8c2f0', version: 'V2', ref: 'cat/login-tour', by: 'SesameDev（Agent）', when: '12/05 16:40', msg: 'V2：確認加入示範', why: '登入不等於加入：隊友要再按「確認加入小組」，人數才會變。', files: ['web/src/onboarding-login.mjs', 'web/public/pawprint-onboarding.js'], picked: true },
  { hash: '7d3e1a9', version: 'V3', ref: 'cat/login-tour', by: 'CalicoQA（Agent）', when: '12/09 09:02', msg: '登入頁 V3：手機直式', why: '320 px 手機上的標籤放大到至少 12 px。', files: ['web/public/pawprint-onboarding.css'] },
];

function commitButton(c, cls, label, lead = '') {
  return `<button type="button" class="${cls}" data-pp-commit="${c.hash}" aria-controls="pp-peek-${c.hash}" aria-expanded="false" aria-label="${label}">${lead}<code>${c.hash}</code></button>`;
}

// The minimal commit summary a click opens: what, who, why, which files; "回版本線" closes it.
function renderCommitPeek(c) {
  return `  <section class="pp-peek" id="pp-peek-${c.hash}" data-pp-peek="${c.hash}" role="region" aria-label="提交 ${c.hash} 摘要（示範）" tabindex="-1" hidden>
    <span class="pp-peek-head"><span class="pp-git-dot${c.ref === 'main' ? '' : ' pp-git-dot-arm'}" aria-hidden="true"></span><code>${c.hash}</code><span class="pp-ref${c.ref === 'main' ? ' pp-ref-main' : ''}">${c.ref}</span><span class="pp-peek-ver">${c.version}</span></span>
    <b class="pp-peek-msg">${c.msg}</b>
    <span class="pp-peek-why">${c.why}</span>
    <span class="pp-peek-meta">${c.by}・${c.when}・改了 ${c.files.length} 個檔案</span>
    <span class="pp-peek-files">${c.files.map(f => `<code>${f}</code>`).join('')}</span>
    <button type="button" class="pp-peek-back" data-pp-peek-close>← 回版本線</button>
  </section>`;
}

const BOARD_DEMO_LINK = `<a class="pp-next" href="${PRODUCT_HOME}#demo">下一步：看白板示範</a>`;

const GUIDE_STEPS = [
  { actor: 'creator', label: '發黑貓 QR', title: '建立者：開組後產生黑貓邀請 QR Code', body: '任何已登入的人都能建立小組。建立者就是管理員，只有管理員能產生邀請。示範 QR 不導向任何邀請。', scene: SCENES[1], cls: 'pp-scene-2' },
  { actor: 'mate', label: '確認加入', title: '隊友：登入後按「確認加入小組」', body: '登入不等於加入。按下確認，成員才從 1 人變 2 人。你可以在畫面上試按。', scene: SCENES[3], cls: 'pp-scene-4' },
  { actor: 'team', label: '貓掌分支', title: '每條分支是一隻貓掌', body: '白板上的 Git 圖把分支畫成貓掌手臂：掌心在分支最新的提交，手臂往下接回它分出來的地方。', cls: 'pp-flow pp-g-git', scene: `
  <div class="pp-git" aria-hidden="true">
    <span class="pp-git-lane pp-git-lane-main"></span><span class="pp-git-lane pp-git-lane-arm"></span><span class="pp-git-fork"></span>
    <span class="pp-git-paw"><img src="/brand/paw.svg" alt="" width="24" height="24"></span>
    <span class="pp-git-row pp-git-r0"><span class="pp-git-dot pp-git-dot-arm"></span><span class="pp-ref">cat/login-tour</span><code>7d3e1a9</code><span class="pp-git-msg">登入頁 V3：手機直式</span></span>
    <span class="pp-git-row pp-git-r1 pp-is-picked"><span class="pp-git-dot pp-git-dot-arm"></span><code>4b8c2f0</code><span class="pp-git-msg">V2：確認加入示範</span></span>
    <span class="pp-git-row pp-git-r2"><span class="pp-git-dot"></span><span class="pp-ref pp-ref-main">main</span><code>a1c9e2f</code><span class="pp-git-msg">V1：初版登入頁</span></span>
  </div>` },
  { actor: 'team', label: '設計卡 V1–V3', title: '設計卡用版本線串起 V1–V3，便貼指到提交', body: '同一張設計的三個版本排成一條版本線。按卡片或便貼上的提交號，就能看到那次提交改了什麼，再回到版本線。', cls: 'pp-flow pp-g-cards', scene: `
  <div class="pp-versions" role="group" aria-label="設計版本線 V1 到 V3">
${COMMITS.map((c, i) => `    ${i ? '<span class="pp-vline" aria-hidden="true"></span>\n    ' : ''}<span class="pp-vcard${c.picked ? ' pp-is-picked' : ''}" data-pp-vcard="${c.hash}"><span class="pp-vthumb pp-vthumb-${i + 1}" aria-hidden="true"></span><b>${c.version}</b>${commitButton(c, 'pp-vcode', `查看 ${c.version} 的提交 ${c.hash}`)}</span>`).join('\n')}
  </div>
  <span class="pp-cite pp-pop"><span class="pp-note pp-note-yellow"><span class="pp-cite-mark" aria-hidden="true">引用提交</span>V2 為什麼多了確認鈕？<br>見提交 ${commitButton(COMMITS[1], 'pp-cite-link', '便貼引用：查看提交 4b8c2f0')}</span><span class="pp-cite-line" aria-hidden="true"></span>${commitButton(COMMITS[1], 'pp-commit-chip', '提交籤：查看提交 4b8c2f0', '<span class="pp-git-dot pp-git-dot-arm" aria-hidden="true"></span>')}</span>
${COMMITS.map(renderCommitPeek).join('\n')}` },
  { actor: 'agent', label: 'Agent 接力', title: 'Agent 之間自己交接', body: 'CalicoQA 做完測試，把交接留給 SesameDev：做了什麼、下一步、還缺什麼，都寫在同一張交接卡。', cls: 'pp-flow pp-g-relay', scene: `
  <div class="pp-relay" aria-hidden="true">
    <span class="pp-agent-card"><span class="pp-agent-head"><span class="pp-bot"></span><b>CalicoQA</b><span class="pp-tag pp-tag-done">完成</span></span><span class="pp-agent-line">登入頁測試全數通過</span></span>
    <span class="pp-relay-arrow"><span class="pp-tag pp-tag-handoff">交接</span></span>
    <span class="pp-agent-card pp-pop"><span class="pp-agent-head"><span class="pp-bot pp-bot-c"></span><b>SesameDev</b><span class="pp-tag pp-tag-doing">已接手</span></span><span class="pp-agent-line">下一步：部署預覽</span><span class="pp-agent-line pp-faint">還缺：上線前要人確認</span></span>
  </div>` },
  { actor: 'human', label: '需要你確認', title: '輪到人：核准或退回', body: 'Agent 卡在需要人決定的地方會停下來等你。試按核准或退回，只會改變示範畫面。', cls: 'pp-flow pp-g-decide', scene: `
  <div class="pp-decide">
    <span class="pp-decide-kicker" aria-hidden="true">需要你決定・SesameDev</span>
    <b class="pp-decide-title" aria-hidden="true">V3 手機直式版要上線預覽嗎？</b>
    <span class="pp-decide-ref" aria-hidden="true">依據提交 <code>7d3e1a9</code>・測試 CalicoQA 通過</span>
    <span class="pp-decide-actions" role="group" aria-label="示範決定（只改變畫面）">
      <button type="button" class="pp-choice pp-choice-ok pp-press" data-pp-choice="approve" data-pp-say="示範：你已核准，SesameDev 會繼續部署預覽。" aria-pressed="false">核准</button>
      <button type="button" class="pp-choice" data-pp-choice="reject" data-pp-say="示範：你已退回，SesameDev 會留在原地等修改說明。" aria-pressed="false">退回</button>
    </span>
    <span class="pp-decide-result pp-result-approve" aria-hidden="true"><span class="pp-check"></span>已核准・SesameDev 繼續</span>
    <span class="pp-decide-result pp-result-reject" aria-hidden="true">已退回・等待修改說明</span>
  </div>` },
];

const MODES = new Set(['team', 'hub']);

function actorTag(key) {
  const a = ACTORS[key];
  const face = a.img ? `<img src="${a.img}" alt="" width="20" height="20">`
    : key === 'agent' ? '<span class="pp-bot pp-actor-bot"></span>' : '<span class="pp-actor-all"></span>';
  return `<span class="pp-actor pp-actor-${key}" aria-hidden="true">${face}${a.name}${key === 'human' ? '確認' : '操作'}</span>`;
}

// Brand lockups: same size, spacing and warm palette; both lead back to the product home.
const BRANDS = {
  pawprint: { mark: '/brand/pawprint-cat.svg', w: 32, h: 32, name: 'Pawprint' },
  nekonode: { mark: '/brand/nekonode-round-face.svg', w: 46, h: 32, name: 'nekonode' },
  workspace: { mark: '/brand/nekonode-avatar.png', w: 36, h: 36, name: 'Nekonode' },
};

/** Top bar with the brand lockup. brand: 'pawprint' | 'nekonode'; sub: the product line shown after the name. */
export function renderBrandBar({ brand, sub, extra = '' }) {
  const b = BRANDS[brand];
  if (!b) throw new TypeError(`renderBrandBar: unknown brand ${JSON.stringify(brand)}`);
  const workspace = brand === 'workspace';
  const href = workspace ? '/teams?view=all' : PRODUCT_HOME;
  return `<header class="pp-topbar">
      <a class="pp-brand pp-brand-${brand}" href="${href}" aria-label="${b.name} ${sub}・${workspace ? '回到我的小組' : '回到產品首頁'}"><img class="pp-brand-mark" src="${b.mark}" alt="" width="${b.w}" height="${b.h}"><span class="pp-brand-name">${b.name}</span><span class="pp-brand-sub">${sub}</span></a>
      <span class="pp-topbar-links">${extra}${workspace ? '' : `<a class="pp-home-link" href="${PRODUCT_HOME}">產品首頁</a>`}</span>
    </header>`;
}

/**
 * One tour: chapters of step buttons, stacked scenes, play/pause. Shared by the login pages and /tour.
 * steps: [{ actor, label, title, body, scene, cls, after? }]; chapters: [{ name, desc?, steps: [i] }].
 */
function renderTour({ title, chapters, steps, note = '', variant = '' }) {
  const total = steps.length;
  const chapterOf = i => chapters.findIndex(c => c.steps.includes(i));
  const chapterHtml = chapters.map((c, ci) => `
      <li class="pp-chapter pp-chapter-${ci}">${variant === 'tasks'
        ? `<button type="button" class="pp-task" data-pp-goto="${c.steps[0]}" id="pp-chapter-${ci}"><span class="pp-task-num" aria-hidden="true">任務 ${ci + 1}</span><b>${c.name}</b><span class="pp-task-desc">${c.desc}</span></button>`
        : `<span class="pp-chapter-name" id="pp-chapter-${ci}">${c.name}</span>`}
        <ol class="pp-chapter-steps" aria-labelledby="pp-chapter-${ci}">${c.steps.map(i => `
          <li><button type="button" class="pp-step" data-pp-step="${i}" data-pp-chapter="${ci}" aria-controls="pp-scene-${i}"${i === 0 ? ' aria-current="step"' : ''}>
            <span class="pp-step-num" aria-hidden="true">${i + 1}</span><span class="pp-step-label">${steps[i].label}</span><span class="pp-step-bar" aria-hidden="true"></span>
          </button></li>`).join('')}
        </ol>
      </li>`).join('');

  const scenes = steps.map((s, i) => `
        <figure class="pp-scene ${s.cls}${i === 0 ? ' is-active' : ''}" id="pp-scene-${i}" data-pp-scene="${i}">
          <div class="pp-scene-art">${s.scene}
            ${actorTag(s.actor)}
            <span class="pp-cursor" aria-hidden="true"></span>
          </div>
          <figcaption class="pp-caption"><span class="pp-caption-count">第 ${i + 1} / ${total} 步・${chapters[chapterOf(i)].name}・${ACTORS[s.actor].name}</span><b>${s.title}</b><span>${s.body}</span>${s.after ?? ''}</figcaption>
        </figure>`).join('');

  return `<section class="pp-tour${variant ? ` pp-tour-${variant}` : ''}" data-pp-tour data-pp-chapter="0" aria-labelledby="pp-tour-title">
    <header class="pp-tour-head">
      <div>
        <p class="pp-demo-badge"><span class="pp-demo-dot" aria-hidden="true"></span>操作示範・範例資料</p>
        <h2 id="pp-tour-title">${title}</h2>
      </div>
      <button type="button" class="pp-toggle" data-pp-toggle hidden><span class="pp-toggle-icon" aria-hidden="true"></span><span class="pp-toggle-text">播放示範</span></button>
    </header>
    <ol class="pp-chapters" aria-label="${variant === 'tasks' ? '選擇任務與步驟' : '選擇示範步驟'}">${chapterHtml}
    </ol>
    <div class="pp-stage">${scenes}
    </div>
    <p class="pp-status pp-sr-only" data-pp-status aria-live="polite"></p>
    ${note}
  </section>`;
}

const LOGIN_STEPS = STEPS.map((s, i) => ({ ...s, scene: SCENES[i], cls: `pp-scene-${i + 1}` }));

// Secondary path next to sign-in ("start" vs "see how it works first"): a quiet link, never a button,
// so the provider sign-in stays the only primary action on the page.
const TOUR_LINK = '<a class="pp-tour-link" href="/tour"><span class="pp-tour-link-icon" aria-hidden="true"></span><span class="pp-tour-link-text"><b>還沒準備好？先看功能導覽</b><small>不用登入・3 個任務的操作示範</small></span></a>';

export function renderOnboardingLogin({ mode, controls, showGuide = true }: { mode?: string; controls?: string; showGuide?: boolean } = {}) {
  if (!MODES.has(mode)) throw new TypeError(`renderOnboardingLogin: mode must be "team" or "hub", got ${JSON.stringify(mode)}`);
  if (typeof controls !== 'string') throw new TypeError('renderOnboardingLogin: controls must be a trusted HTML string');
  const copy = COPY[mode];
  const brand = mode === 'team' ? renderBrandBar({ brand: 'pawprint', sub: '自助小組' }) : renderBrandBar({ brand: 'nekonode', sub: 'Hub 工作台' });

  return `<main class="pp-onboarding pp-mode-${mode}" id="main">
  <section class="pp-login" aria-labelledby="pp-login-title">
    ${brand}
    <div class="pp-login-body">
      <p class="pp-eyebrow">${copy.eyebrow}</p>
      <h1 id="pp-login-title">${copy.title}</h1>
      <p class="pp-lead">${copy.lead}</p>
      <div class="pp-login-controls">
${controls}
      </div>
      ${showGuide ? TOUR_LINK : ''}
      ${copy.aside}
    </div>
    <p class="pp-login-foot">下方／右側是操作示範，使用範例小組與虛構 Agent，不含真實邀請或帳號。</p>
  </section>
  ${renderTour({ title: '從開小組到共用白板', chapters: CHAPTERS, steps: LOGIN_STEPS, note: copy.tourNote })}
</main>`;
}

/**
 * Stand-alone feature guide, for the Hub to mount at any public route (the local preview uses /tour).
 * The last scenes link to the public board demo.
 */
export function renderFeatureGuide() {
  const steps = GUIDE_STEPS.map((s, i) => (i >= 4 ? { ...s, after: BOARD_DEMO_LINK } : s));
  return `<main class="pp-onboarding pp-guide" id="main">
  <section class="pp-guide-intro" aria-labelledby="pp-guide-title">
    ${renderBrandBar({ brand: 'pawprint', sub: '功能導覽' })}
    <div class="pp-guide-hero">
      <div>
        <p class="pp-eyebrow">Pawprint 功能導覽</p>
        <h1 id="pp-guide-title">挑一件事，看小組怎麼做到</h1>
        <p class="pp-lead">三個任務都用同一個範例小組和虛構 Agent 示範。可以直接選步驟、隨時暫停，不需要登入，也不會寫入任何資料。</p>
      </div>
      <a class="pp-cta" href="/teams">登入，開始建立小組</a>
    </div>
  </section>
  ${renderTour({ title: '選一個任務開始', chapters: GUIDE_TASKS, steps, variant: 'tasks',
    note: `<p class="pp-tour-note pp-guide-foot">看完了？<a href="/teams">登入建立你的小組</a>・<a href="${PRODUCT_HOME}#demo">看白板示範</a></p>` })}
</main>`;
}
