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
    lead: '登入後就能建立小組、用黑貓 QR Code 邀請隊友，建立並命名 Agent，再一起打開共用白板。',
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

const MODES = new Set(['team', 'hub']);

function actorTag(key) {
  const a = ACTORS[key];
  const face = a.img ? `<img src="${a.img}" alt="" width="20" height="20">` : '<span class="pp-actor-all"></span>';
  return `<span class="pp-actor pp-actor-${key}" aria-hidden="true">${face}${a.name}操作</span>`;
}

export function renderOnboardingLogin({ mode, controls } = {}) {
  if (!MODES.has(mode)) throw new TypeError(`renderOnboardingLogin: mode must be "team" or "hub", got ${JSON.stringify(mode)}`);
  if (typeof controls !== 'string') throw new TypeError('renderOnboardingLogin: controls must be a trusted HTML string');
  const copy = COPY[mode];
  const total = STEPS.length;

  const chapters = CHAPTERS.map((c, ci) => `
      <li class="pp-chapter"><span class="pp-chapter-name" id="pp-chapter-${ci}">${c.name}</span>
        <ol class="pp-chapter-steps" aria-labelledby="pp-chapter-${ci}">${c.steps.map(i => `
          <li><button type="button" class="pp-step" data-pp-step="${i}" aria-controls="pp-scene-${i}"${i === 0 ? ' aria-current="step"' : ''}>
            <span class="pp-step-num" aria-hidden="true">${i + 1}</span><span class="pp-step-label">${STEPS[i].label}</span><span class="pp-step-bar" aria-hidden="true"></span>
          </button></li>`).join('')}
        </ol>
      </li>`).join('');

  const scenes = STEPS.map((s, i) => `
        <figure class="pp-scene pp-scene-${i + 1}${i === 0 ? ' is-active' : ''}" id="pp-scene-${i}" data-pp-scene="${i}">
          <div class="pp-scene-art">${SCENES[i]}
            ${actorTag(s.actor)}
            <span class="pp-cursor" aria-hidden="true"></span>
          </div>
          <figcaption class="pp-caption"><span class="pp-caption-count">第 ${i + 1} / ${total} 步・${ACTORS[s.actor].name}</span><b>${s.title}</b><span>${s.body}</span></figcaption>
        </figure>`).join('');

  return `<main class="pp-onboarding pp-mode-${mode}" id="main">
  <section class="pp-login" aria-labelledby="pp-login-title">
    <a class="pp-brand" href="${mode === 'team' ? '/teams' : '/login'}"><img src="/brand/pawprint-cat.svg" alt="" width="32" height="32"><span>Pawprint</span></a>
    <div class="pp-login-body">
      <p class="pp-eyebrow">${copy.eyebrow}</p>
      <h1 id="pp-login-title">${copy.title}</h1>
      <p class="pp-lead">${copy.lead}</p>
      <div class="pp-login-controls">
${controls}
      </div>
      ${copy.aside}
    </div>
    <p class="pp-login-foot">下方／右側是操作示範，使用範例小組與虛構 Agent，不含真實邀請或帳號。</p>
  </section>
  <section class="pp-tour" data-pp-tour aria-labelledby="pp-tour-title">
    <header class="pp-tour-head">
      <div>
        <p class="pp-demo-badge"><span class="pp-demo-dot" aria-hidden="true"></span>操作示範・範例資料</p>
        <h2 id="pp-tour-title">從開小組到共用白板</h2>
      </div>
      <button type="button" class="pp-toggle" data-pp-toggle hidden><span class="pp-toggle-icon" aria-hidden="true"></span><span class="pp-toggle-text">播放示範</span></button>
    </header>
    <ol class="pp-chapters" aria-label="選擇示範步驟">${chapters}
    </ol>
    <div class="pp-stage">${scenes}
    </div>
    <p class="pp-status pp-sr-only" data-pp-status aria-live="polite"></p>
    ${copy.tourNote}
  </section>
</main>`;
}
