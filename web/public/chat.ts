// L-14 nekonode 聊天頁。介面契約見 docs/07f-ticket-L14-chat.md。
// 設計原則：一眼看懂「送到了沒」；不出現工程用語；手機優先；失敗時告訴使用者可以怎麼辦。
const CATS = ['original', 'black', 'white', 'blue', 'orange-tabby', 'tuxedo', 'calico', 'tortoiseshell', 'colorpoint'];
const KIND_LABEL = { handoff: '交接', help: '求助', task: '任務', decision: '決策' };
const THREAD_POLL_MS = 5000, LIST_POLL_MS = 15000, GROUP_GAP_MS = 5 * 60_000, MAX_LEN = 2000;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const catSrc = (cat, walk = false) => `/brand/cats/${CATS.includes(cat) ? cat : 'original'}${walk ? '-walk' : ''}.png`;
const demo = document.body.dataset.demo === '1';

// ---- 時間（台北時區）----
const tz = 'Asia/Taipei';
const dayKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const hm = d => new Intl.DateTimeFormat('zh-TW', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
function dayLabel(d) {
  const today = dayKey(new Date()), yesterday = dayKey(new Date(Date.now() - 86_400_000)), k = dayKey(d);
  if (k === today) return '今天';
  if (k === yesterday) return '昨天';
  return new Intl.DateTimeFormat('zh-TW', { timeZone: tz, month: 'numeric', day: 'numeric', weekday: 'short' }).format(d);
}
function rowTime(iso) {
  if (!iso) return '';
  const d = new Date(iso), k = dayKey(d);
  if (k === dayKey(new Date())) return hm(d);
  if (k === dayKey(new Date(Date.now() - 86_400_000))) return '昨天';
  return new Intl.DateTimeFormat('zh-TW', { timeZone: tz, month: 'numeric', day: 'numeric' }).format(d);
}

// ---- 本機已讀位置（只影響「新訊息」提示；隨時可能被清掉，所以都包 try）----
const seenKey = peer => 'nekonode.chat.seen.' + peer;
function seen(peer) { try { return Number(localStorage.getItem(seenKey(peer)) || 0); } catch { return 0; } }
function markSeen(peer, id) { try { if (Number(id) > seen(peer)) localStorage.setItem(seenKey(peer), String(id)); } catch {} }

// ---- 資料來源：正式 API 或 demo 假資料 ----
const api = demo ? demoApi() : {
  async get(path) {
    const r = await fetch(path, { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (r.status === 401) { location.href = '/login'; throw new Error('請先登入'); }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(body.error || '暫時讀不到，稍後會自動重試'), { status: r.status });
    return body;
  },
  async send(peer, text, clientId) {
    let r;
    try {
      r = await fetch('/api/pm/chat/send', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ peer, text, client_id: clientId }) });
    } catch { throw Object.assign(new Error('連不上 nekonode，沒有送出。'), { retryable: true }); }
    if (r.status === 401) { location.href = '/login'; throw new Error('請先登入'); }
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(body.error || '沒有送出。'), { code: body.code, retryable: body.retryable === true || r.status >= 500 });
    return body.message;
  },
};

// ---- 狀態 ----
const state = { me: null, conversations: [], peer: null, peerView: null, messages: [], pending: [], dividerAfter: null, lastListError: false };
const app = $('chat-app'), list = $('chat-conversations'), scroller = $('chat-scroll'), box = $('chat-messages');
const input = $<HTMLTextAreaElement>('chat-input'), sendBtn = $<HTMLButtonElement>('chat-send'), composer = $<HTMLFormElement>('chat-composer'), jump = $('chat-jump'), banner = $('chat-banner');

function showBanner(text) { banner.textContent = text; banner.hidden = !text; }

// ---- 聊天清單 ----
async function loadList() {
  try {
    const data = await api.get('/api/pm/chat');
    state.me = data.me; state.conversations = data.conversations || [];
    state.lastListError = false; showBanner('');
    renderMe(); renderList();
  } catch (e) {
    if (!state.lastListError) showBanner('暫時連不上 nekonode，稍後會自動重試。');
    state.lastListError = true;
    if (!state.conversations.length) list.replaceChildren(el('li', 'chat-loading', '暫時讀不到對話，稍後會自動重試。'));
  }
}
function renderMe() {
  const me = $('chat-me');
  if (!state.me) return;
  const img = el('img'); img.src = catSrc(state.me.cat); img.alt = ''; img.width = 32; img.height = 32;
  me.replaceChildren(img, el('span', '', state.me.name));
}
function renderList() {
  const rows = state.conversations;
  if (!rows.length) {
    const li = el('li', 'chat-empty'), img = el('img'); img.src = catSrc(state.me?.cat); img.alt = '';
    li.append(img, el('p', '', '還沒有可以聊天的對象。'), el('p', '', '組員用一行安裝接上 nekonode 後，就會出現在這裡。'));
    list.replaceChildren(li); return;
  }
  const talked = rows.filter(c => c.lastText), fresh = rows.filter(c => !c.lastText);
  const items = [];
  for (const c of talked) items.push(row(c));
  if (fresh.length) { items.push(el('li', 'chat-section', talked.length ? '還沒聊過' : '可以聊天的對象')); for (const c of fresh) items.push(row(c)); }
  list.replaceChildren(...items);
}
function row(c) {
  const li = el('li'), b = el('button', 'chat-row');
  b.type = 'button'; b.dataset.peer = c.peer;
  if (c.peer === state.peer) b.setAttribute('aria-current', 'true');
  const isNew = c.lastText && !c.lastMine && Number(c.latestId) > seen(c.peer);
  if (isNew) b.classList.add('chat-row-new');
  const img = el('img', 'chat-avatar'); img.src = catSrc(c.cat); img.alt = ''; img.width = 46; img.height = 46;
  const main = el('div', 'chat-row-main'), top = el('div', 'chat-row-top'), bottom = el('div', 'chat-row-bottom');
  top.append(el('span', 'chat-row-name', c.name), el('span', 'chat-row-code', c.subtitle || ''), el('span', 'chat-row-time', rowTime(c.lastAt)));
  const last = el('span', 'chat-row-last');
  if (!c.lastText) last.textContent = '點這裡開始聊天';
  else {
    if (c.lastMine) {
      if (c.lastStatus === 'read') last.append(el('span', 'is-status', '已讀 '));
      else if (c.lastStatus === 'delivered') last.append(el('span', 'is-status', '已送達 '));
      last.append('你：');
    }
    last.append(firstLine(c.lastText));
  }
  bottom.append(last);
  if (isNew) { const dot = el('span', 'chat-dot'); dot.setAttribute('aria-label', '有新訊息'); bottom.append(dot); }
  main.append(top, bottom);
  b.append(img, main);
  b.setAttribute('aria-label', `${c.name}${isNew ? '，有新訊息' : ''}${c.lastText ? '，最後訊息：' + firstLine(c.lastText) : ''}`);
  b.addEventListener('click', () => openThread(c.peer));
  li.append(b); return li;
}
const firstLine = t => String(t || '').split('\n').find(s => s.trim()) || '';

// ---- 對話 ----
async function openThread(peer, { push = true } = {}) {
  // 待送／失敗的訊息依對象保留：切換對話再回來，仍可看到並重試。
  if (state.peer !== peer) { state.messages = []; state.dividerAfter = undefined; box.replaceChildren(); }
  state.peer = peer;
  app.dataset.view = 'thread';
  if (push && location.hash !== '#with=' + encodeURIComponent(peer)) history.pushState({ peer }, '', '#with=' + encodeURIComponent(peer));
  const c = state.conversations.find(x => x.peer === peer);
  if (c) setPeerHeader(c);
  composer.hidden = false;
  renderList();
  await loadThread(true);
  if (matchMedia('(min-width:860px)').matches) input.focus();
}
function setPeerHeader(p) {
  $('chat-peer-name').textContent = p.name; $('chat-peer-sub').textContent = p.subtitle || '';
  const img = $<HTMLImageElement>('chat-peer-cat'); img.src = catSrc(p.cat); img.hidden = false;
  document.title = p.name + ' · nekonode';
}
async function loadThread(first = false) {
  if (!state.peer) return;
  const peer = state.peer;
  try {
    const data = await api.get('/api/pm/chat/thread?peer=' + encodeURIComponent(peer));
    if (state.peer !== peer) return;
    state.peerView = data.peer; setPeerHeader(data.peer);
    state.messages = data.messages || [];
    // 「以下是新訊息」：開啟當下，第一則對方傳來、而且比上次看到的還新的訊息上方（自己的訊息不算；不放在最開頭）。
    if (state.dividerAfter === undefined) {
      const last = seen(peer), idx = state.messages.findIndex(m => !m.mine && Number(m.id) > last);
      state.dividerAfter = last && idx > 0 ? state.messages[idx].id : null;
    }
    // 已經出現在伺服器清單裡的待送訊息就移除，避免重複。
    const ids = new Set(state.messages.map(m => m.id));
    state.pending = state.pending.filter(p => p.peer !== peer || !p.id || !ids.has(p.id));
    renderThread(first);
    const newest = state.messages.at(-1);
    if (newest && !document.hidden) markSeen(peer, newest.id);
  } catch (e) {
    if (first) box.replaceChildren(el('li', 'chat-hello', e.status === 404 ? '找不到這個對象。' : '暫時讀不到訊息，稍後會自動重試。'));
  }
}
function nearBottom() { return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120; }
function renderThread(forceBottom = false) {
  const stick = forceBottom || nearBottom();
  const all = [...state.messages, ...state.pending.filter(p => p.peer === state.peer && (!p.id || !state.messages.some(m => m.id === p.id)))];
  if (!all.length) {
    const li = el('li', 'chat-hello'), img = el('img'); img.src = catSrc(state.peerView?.cat); img.alt = '';
    li.append(img, el('p', '', `跟 ${state.peerView?.name ?? '對方'} 說聲嗨吧！`), el('p', '', '訊息送到後，泡泡下方會亮綠燈。'));
    box.replaceChildren(li); return;
  }
  const out = []; let prev = null, prevDay = null;
  for (const m of all) {
    const at = new Date(m.at || Date.now()), d = dayKey(at);
    if (d !== prevDay) { out.push(el('li', 'chat-day', dayLabel(at))); prevDay = d; prev = null; }
    if (state.dividerAfter && m.id === state.dividerAfter) { out.push(el('li', 'chat-new', '以下是新訊息')); prev = null; }
    // @ts-expect-error -- Date minus Date is the gap in milliseconds.
    const follow = prev && prev.mine === m.mine && prev.authorName === m.authorName && (at - new Date(prev.at || Date.now())) < GROUP_GAP_MS;
    out.push(message(m, follow));
    prev = m;
  }
  box.replaceChildren(...out);
  if (stick) scroller.scrollTop = scroller.scrollHeight;
  else if (state.messages.at(-1) && !state.messages.at(-1).mine) jump.hidden = false;
}
function message(m, follow) {
  const li = el('li', 'chat-msg' + (m.mine ? ' is-mine' : '') + (follow ? ' is-follow' : ' is-first') + (m.status === 'failed' ? ' is-failed' : ''));
  const img = el('img', 'chat-avatar'); img.src = catSrc(m.cat); img.alt = ''; img.width = 36; img.height = 36;
  const col = el('div', 'chat-col');
  if (!m.mine && !follow) col.append(el('span', 'chat-author', m.authorName));
  const line = el('div', 'chat-row-inline'), bubble = el('div', 'chat-bubble');
  if (KIND_LABEL[m.kind]) bubble.append(el('span', 'chat-kind', KIND_LABEL[m.kind]));
  bubble.append(m.text);
  const meta = el('div', 'chat-meta');
  if (m.mine) meta.append(statusChip(m));
  if (m.status !== 'sending' && m.status !== 'failed') meta.append(el('span', '', hm(new Date(m.at))));
  if (m.status === 'sending') { const w = el('span', 'chat-walker'); w.style.backgroundImage = `url(${catSrc(state.me?.cat, true)})`; w.setAttribute('aria-hidden', 'true'); meta.prepend(w); }
  line.append(bubble, meta);
  col.append(line);
  li.append(img, col);
  return li;
}
function statusChip(m) {
  if (m.status === 'failed') {
    const b = el('button', 'chat-status is-failed', m.error ? m.error + ' 點這裡重試' : '沒送出，點這裡重試');
    b.type = 'button'; b.addEventListener('click', () => resend(m)); return b;
  }
  const label = { sending: '傳送中…', delivered: '已送達', read: m.readAt ? '已讀 ' + hm(new Date(m.readAt)) : '已讀' }[m.status] || '已送達';
  const s = el('span', 'chat-status is-' + (m.status || 'delivered'), label);
  s.title = { sending: '正在送出', delivered: '已經存到 nekonode，對方下次打開 AI 就看得到', read: '對方的 AI 已經收到原文' }[m.status] || '';
  return s;
}

// ---- 送出 ----
function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 132) + 'px'; sendBtn.disabled = !input.value.trim(); }
input.addEventListener('input', autoGrow);
input.addEventListener('keydown', e => {
  // 輸入法選字中按 Enter 只是確認文字，不送出；Shift+Enter 換行。
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); composer.requestSubmit(); }
});
composer.addEventListener('submit', e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || !state.peer) return;
  if (text.length > MAX_LEN) { showBanner(`一則訊息最多 ${MAX_LEN} 字，請分成幾則送。`); return; }
  const m = { clientId: crypto.randomUUID(), peer: state.peer, mine: true, text, at: new Date().toISOString(),
    authorName: state.me?.name, cat: state.me?.cat, kind: 'chat', status: 'sending' };
  state.pending.push(m);
  input.value = ''; autoGrow();
  renderThread(true);
  deliver(m);
});
async function deliver(m) {
  m.status = 'sending'; m.error = null; renderThread(true);
  try {
    const saved = await api.send(m.peer, m.text, m.clientId);
    Object.assign(m, saved, { status: saved.status || 'delivered' });
    renderThread(); loadList();
  } catch (e) {
    m.status = 'failed';
    m.error = e.code === 'secret' ? '訊息裡好像有密碼或金鑰，為了安全沒有送出。請刪掉那段再送。'
      : e.code === 'empty' ? '訊息是空的。' : e.code === 'too_long' ? `一則訊息最多 ${MAX_LEN} 字。`
      : e.retryable ? '連不上 nekonode，沒有送出。' : (e.message || '沒有送出。');
    m.canRetry = e.code !== 'secret' && e.code !== 'empty' && e.code !== 'too_long';
    renderThread();
  }
}
function resend(m) {
  if (m.canRetry === false) { input.value = m.text; autoGrow(); state.pending = state.pending.filter(p => p !== m); renderThread(); input.focus(); return; }
  deliver(m); // 同一個 clientId：伺服器保證不會重複寄出
}

// ---- 導覽 ----
$('chat-back').addEventListener('click', () => { history.length > 1 && location.hash ? history.back() : showList(); });
function showList() { app.dataset.view = 'list'; state.peer = null; composer.hidden = true; document.title = '聊天 · nekonode'; renderList(); }
function fromHash() {
  const m = location.hash.match(/^#with=(.+)$/);
  if (m) openThread(decodeURIComponent(m[1]), { push: false }); else showList();
}
window.addEventListener('popstate', fromHash);
jump.addEventListener('click', () => { scroller.scrollTop = scroller.scrollHeight; jump.hidden = true; });
scroller.addEventListener('scroll', () => { if (nearBottom()) jump.hidden = true; });

// ---- 輪詢（頁面在背景時暫停，回來時立刻更新）----
let threadTimer, listTimer;
function schedule() {
  clearInterval(threadTimer); clearInterval(listTimer);
  if (document.hidden) return;
  threadTimer = setInterval(() => loadThread(), THREAD_POLL_MS);
  listTimer = setInterval(loadList, LIST_POLL_MS);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadList(); loadThread(); } schedule(); });

(async () => { await loadList(); fromHash(); schedule(); })();

// ---- demo 模式：瀏覽器內的假資料，示範完整的狀態變化 ----
function demoApi() {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const me = { name: 'YUI', cat: 'calico' };
  const peers = [
    { peer: 'RedStone', name: '我的 Windows', subtitle: 'RedStone', cat: 'calico', mine: true },
    { peer: 'TealRiver', name: 'Ann 的 Mac', subtitle: 'TealRiver', cat: 'orange-tabby', mine: false },
    { peer: 'AmberFox', name: 'Ben 的 Windows', subtitle: 'AmberFox', cat: 'tuxedo', mine: false },
    { peer: 'MossHill', name: 'Cathy 的 Mac', subtitle: 'MossHill', cat: 'white', mine: false },
  ];
  let seq = 120;
  const retried = new Set();
  const threads = {
    RedStone: [
      { id: '88', at: iso(26 * 3600e3), mine: false, authorName: '我的 Windows', cat: 'calico', kind: 'handoff', text: '登入頁做完了，剩下手機版的排版。\n測試都過了。', status: null },
      { id: '90', at: iso(25.5 * 3600e3), mine: true, authorName: '我的 Mac', cat: 'calico', kind: 'handoff', text: '收到，我接手手機版。', status: 'read', readAt: iso(25.4 * 3600e3) },
      { id: '91', at: iso(40 * 60e3), mine: false, authorName: '我的 Windows', cat: 'calico', kind: 'help', text: 'Windows 一行安裝測試完成，PowerShell 5.1 和 7 都可以用。', status: null },
    ],
    TealRiver: [
      { id: '101', at: iso(3 * 3600e3), mine: false, authorName: 'Ann 的 Mac', cat: 'orange-tabby', kind: 'help', text: '請問架構白板要怎麼匯出成 draw.io？', status: null },
      { id: '102', at: iso(2.9 * 3600e3), mine: true, authorName: 'YUI', cat: 'calico', kind: 'chat', text: '在設計草稿上面按「用 draw.io 編輯」就可以了 😺', status: 'delivered', readAt: null },
    ],
    AmberFox: [
      { id: '110', at: iso(8 * 60e3), mine: false, authorName: 'Ben 的 Windows', cat: 'tuxedo', kind: 'task', text: '我把 Discord 通知的測試接起來了，晚點請幫我看一下。', status: null },
    ],
    MossHill: [],
  };
  const conversations = () => peers.map(p => {
    const t = threads[p.peer], last = t.at(-1);
    return { ...p, lastText: last?.text ?? null, lastAt: last?.at ?? null, lastMine: last?.mine ?? false, lastStatus: last?.mine ? last.status : null, latestId: last?.id ?? null };
  }).sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || '') || (a.lastAt ? -1 : 1));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  return {
    async get(path) {
      await wait(150);
      if (path === '/api/pm/chat') return { me, conversations: conversations() };
      const peer = new URL(path, location.origin).searchParams.get('peer'), p = peers.find(x => x.peer === peer);
      if (!p) throw Object.assign(new Error('找不到這個對象。'), { status: 404 });
      return { peer: p, messages: threads[peer].map(m => ({ ...m })) };
    },
    async send(peer, text, clientId) {
      await wait(1400);
      // 示範失敗：訊息含「失敗」兩字時第一次送出會失敗，按重試就成功。
      if (text.includes('失敗') && !retried.has(clientId)) { retried.add(clientId); throw Object.assign(new Error('連不上 nekonode'), { retryable: true }); }
      if (/password|密碼[:：]|sk-[A-Za-z0-9]/i.test(text)) throw Object.assign(new Error('secret'), { code: 'secret' });
      const m = { id: String(++seq), at: new Date().toISOString(), mine: true, authorName: me.name, cat: me.cat, kind: 'chat', text, status: 'delivered', readAt: null };
      threads[peer].push(m);
      // 示範「已讀」：幾秒後對方的 AI 收到。
      setTimeout(() => { m.status = 'read'; m.readAt = new Date().toISOString(); }, 6000);
      return { ...m };
    },
  };
}
