import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Logo } from '../Logo.tsx';
import {
  KIND_LABEL, KINDS, PAGE_SIZE, createChatApi, shortDay, shortWall, sourceName, taipei,
  type ChatApi, type ChatItem, type ChatKind, type ChatSource, type ChatStatus, type DiscordChannel, type ItemAction, type SourceMessage,
} from './api.ts';

const TABS: Array<{ status: ChatStatus; label: string; empty: string }> = [
  { status: 'proposed', label: '待確認', empty: '目前沒有要你確認的項目。yui貓沒把握的內容會先放在這裡。' },
  { status: 'posted', label: '已上白板', empty: '還沒有從聊天整理上白板的內容。' },
  { status: 'dismissed', label: '已略過', empty: '沒有略過的項目。' },
];

const DONE: Record<ItemAction, { text: string; undo: ItemAction | null }> = {
  post: { text: '已貼上白板', undo: 'unpost' },
  unpost: { text: '已從白板撤下，放回待確認', undo: 'post' },
  dismiss: { text: '已略過', undo: 'restore' },
  restore: { text: '已放回待確認', undo: 'dismiss' },
};

interface Toast { text: string; item?: ChatItem; undo?: ItemAction | null; error?: boolean }

export function ChatInboxPage({ teamId, teamName, api: given }: { teamId: string; teamName: string; api?: ChatApi }) {
  const api = useMemo(() => given ?? createChatApi(teamId), [given, teamId]);
  const [tab, setTab] = useState<ChatStatus>('proposed');
  const [items, setItems] = useState<ChatItem[]>([]);
  const [sources, setSources] = useState<ChatSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // 每次載入有一個編號；切換分頁後，舊分頁晚回來的結果直接丟掉。
  const generation = useRef(0);
  // 分頁位置：最後一次抓到的那一項。卡片被處理掉也不影響「載入更多」。
  const cursor = useRef<string | null>(null);
  // 動作完成時用「現在」的分頁判斷要不要留在列表上（使用者可能已經切到別頁）。
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const boardHref = `/teams/${encodeURIComponent(teamId)}/board`;

  const load = useCallback(async (status: ChatStatus) => {
    const mine = ++generation.current;
    setLoading(true);
    setLoadError('');
    try {
      const r = await api.list(status);
      if (mine !== generation.current) return;
      setItems(r.items);
      setSources(r.sources);
      cursor.current = r.items.at(-1)?.id ?? null;
      setMore(r.items.length >= PAGE_SIZE);
    } catch (e) {
      if (mine === generation.current) setLoadError((e as Error).message);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => { void load(tab); }, [load, tab]);

  // 每次有動作完成就 +1：動作之前送出的背景更新回來時直接丟掉，免得把剛處理掉的卡片又放回來。
  const mutations = useRef(0);
  const acting = useRef(0);

  // 不閃「載入中」的重新整理：重新抓第一頁（連同分頁位置），取代目前列表。
  const refresh = useCallback(async () => {
    if (acting.current) return;
    const mine = generation.current;
    const done = mutations.current;
    const status = tabRef.current;
    try {
      const r = await api.list(status);
      if (mine !== generation.current || status !== tabRef.current || done !== mutations.current || acting.current) return;
      setSources(r.sources);
      setItems(r.items);
      cursor.current = r.items.at(-1)?.id ?? null;
      setMore(r.items.length >= PAGE_SIZE);
    } catch {
      // 背景更新失敗就等下一次。
    }
  }, [api]);

  // 還有訊息在整理時，每 10 秒看一次；回到這個分頁時也看一次。
  const working = sources.some(s => s.pending + s.running > 0);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(t);
  }, [working, refresh]);
  useEffect(() => {
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  useEffect(() => {
    if (!toast || toast.error) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  async function loadMore() {
    const after = cursor.current;
    if (!after) return;
    const mine = generation.current;
    try {
      const r = await api.list(tab, after);
      // 背景更新已經把列表換回第一頁（cursor 變了）：這一頁接不上，丟掉。
      if (mine !== generation.current || after !== cursor.current) return;
      setItems(prev => [...prev, ...r.items.filter(i => !prev.some(p => p.id === i.id))]);
      if (r.items.length) cursor.current = r.items[r.items.length - 1].id;
      setMore(r.items.length >= PAGE_SIZE);
    } catch (e) {
      if (mine === generation.current) setToast({ text: (e as Error).message, error: true });
    }
  }

  async function act(item: ChatItem, action: ItemAction, fromUndo = false) {
    setBusy(item.id);
    acting.current++;
    try {
      const { item: next } = await api.act(item.id, action);
      setItems(prev => next.status === tabRef.current
        ? (prev.some(p => p.id === next.id) ? prev.map(p => p.id === next.id ? next : p) : [next, ...prev])
        : prev.filter(p => p.id !== next.id));
      setToast(fromUndo ? { text: '已復原' } : { text: DONE[action].text, item: next, undo: DONE[action].undo });
    } catch (e) {
      setToast({ text: (e as Error).message, error: true });
    } finally {
      acting.current--;
      mutations.current++;
      setBusy(null);
    }
  }

  function replace(next: ChatItem) {
    mutations.current++;
    setItems(prev => prev.map(p => p.id === next.id ? next : p));
  }

  return (
    <div className="shell inbox-shell">
      <header className="topbar">
        <Logo size={24} title="Pawprint" />
        <a className="crumb" href="/teams?view=all">我的小組</a>
        <span className="crumb-sep">/</span>
        <a className="crumb" href={`/teams/${encodeURIComponent(teamId)}`}>{teamName}</a>
        <span className="spacer" />
        <a className="btn btn-sm" href={boardHref}>回到白板</a>
      </header>
      <main className="inbox-main">
        <section className="inbox-list" aria-labelledby="inbox-title">
          <div className="inbox-head">
            <div>
              <h1 id="inbox-title">聊天收件匣</h1>
              <p className="muted">yui貓從 LINE、Discord 挑出決定、任務、問題、進度和會議。有把握的直接貼上白板，其他的留在這裡等你確認。</p>
            </div>
          </div>
          <div className="inbox-tabs" role="tablist" aria-label="收件匣分頁">
            {TABS.map(t => (
              <button key={t.status} role="tab" aria-selected={tab === t.status} onClick={() => setTab(t.status)}>
                {t.label}{tab === t.status && !loading ? <span className="inbox-count">{items.length}{more ? '+' : ''}</span> : null}
              </button>
            ))}
            <span className="spacer" />
            {working ? <span className="inbox-working">yui貓整理中…</span> : null}
            <button className="btn btn-sm btn-ghost inbox-refresh" onClick={() => void load(tab)}>重新整理</button>
          </div>
          {loadError ? (
            <div className="notice notice-error inbox-notice">{loadError} <button className="btn btn-sm" onClick={() => void load(tab)}>再試一次</button></div>
          ) : loading ? (
            <p className="empty">載入中…</p>
          ) : items.length === 0 ? (
            <div className="inbox-empty">
              <img src="/brand/black.png" width="56" height="56" alt="" />
              <p>{TABS.find(t => t.status === tab)?.empty}</p>
            </div>
          ) : (
            <ul className="inbox-items">
              {items.map(item => (
                <ItemCard key={item.id} item={item} api={api} busy={busy === item.id} boardHref={boardHref}
                  onAct={action => void act(item, action)} onEdited={replace}
                  onError={text => setToast({ text, error: true })} />
              ))}
            </ul>
          )}
          {more && !loading ? <button className="btn inbox-more" onClick={() => void loadMore()}>載入更多</button> : null}
        </section>
        <SourcesPanel api={api} sources={sources} onChanged={() => void load(tab)}
          onToast={setToast} />
      </main>
      {toast ? (
        <div className={'inbox-toast' + (toast.error ? ' is-error' : '')} role="status">
          <span>{toast.text}</span>
          {toast.item && toast.undo ? (
            <button className="btn btn-sm btn-ghost" onClick={() => { const { item, undo } = toast; setToast(null); void act(item!, undo!, true); }}>復原</button>
          ) : null}
          {toast.item?.status === 'posted' ? <a className="btn btn-sm btn-ghost" href={boardHref}>看白板</a> : null}
          <button className="icon-btn" aria-label="關閉" onClick={() => setToast(null)}>×</button>
        </div>
      ) : null}
    </div>
  );
}

function ItemCard({ item, api, busy, boardHref, onAct, onEdited, onError }: {
  item: ChatItem; api: ChatApi; busy: boolean; boardHref: string;
  onAct: (action: ItemAction) => void; onEdited: (item: ChatItem) => void; onError: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const meta: string[] = [];
  if (item.owners.length) meta.push('負責 ' + item.owners.join('、'));
  if (item.dueDate || item.dueText) meta.push('期限 ' + (item.dueDate ? shortDay(item.dueDate) : item.dueText));
  if (item.meetingAt) meta.push('時間 ' + shortWall(item.meetingAt));
  const lowConfidence = item.status === 'proposed' && item.confidence != null && item.confidence < 0.5;
  return (
    <li className={`inbox-item kind-${item.kind ?? 'none'}`}>
      <div className="inbox-item-top">
        <span className={`inbox-kind kind-${item.kind ?? 'none'}`}>{item.kind ? KIND_LABEL[item.kind] : '未分類'}</span>
        {item.origin === 'pin' ? <span className="inbox-chip">📌 有人釘選</span> : null}
        {item.status === 'posted' && item.autoPosted ? <span className="inbox-chip">yui貓自動貼上</span> : null}
        {lowConfidence ? <span className="inbox-chip is-faint">yui貓不太確定</span> : null}
        <span className="spacer" />
        <span className="inbox-from">{sourceName(item.source)} · {taipei(item.firstSentAt ?? item.createdAt)}</span>
      </div>
      {editing ? (
        <EditForm item={item} api={api} onCancel={() => setEditing(false)} onError={onError}
          onSaved={next => { onEdited(next); setEditing(false); }} />
      ) : (
        <>
          <h3 className="inbox-title">{item.title}</h3>
          {item.detail ? <p className="inbox-detail">{item.detail}</p> : null}
          {meta.length ? <p className="inbox-meta">{meta.join(' · ')}</p> : null}
          {item.decidedBy && item.status !== 'proposed' ? (
            <p className="inbox-meta">{item.decidedBy} {item.status === 'posted' ? '貼上' : '略過'} · {taipei(item.decidedAt)}</p>
          ) : null}
          <div className="inbox-actions">
            {item.status === 'proposed' ? <>
              <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => onAct('post')}>貼上白板</button>
              <button className="btn btn-sm" disabled={busy} onClick={() => onAct('dismiss')}>略過</button>
            </> : null}
            {item.status === 'posted' ? <>
              <a className="btn btn-sm" href={item.noteId ? `${boardHref}#item=${encodeURIComponent(item.noteId)}` : boardHref}>到白板看</a>
              <button className="btn btn-sm" disabled={busy} onClick={() => onAct('unpost')}>從白板撤下</button>
            </> : null}
            {item.status === 'dismissed' ? (
              <button className="btn btn-sm" disabled={busy} onClick={() => onAct('restore')}>放回待確認</button>
            ) : null}
            {item.status !== 'dismissed' ? <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setEditing(true)}>修改</button> : null}
            <button className="btn btn-sm btn-ghost" aria-expanded={showSource} onClick={() => setShowSource(v => !v)}>
              {showSource ? '收起原文' : '看原文'}
            </button>
          </div>
        </>
      )}
      {showSource ? <SourceMessages api={api} itemId={item.id} /> : null}
    </li>
  );
}

function EditForm({ item, api, onSaved, onCancel, onError }: {
  item: ChatItem; api: ChatApi; onSaved: (item: ChatItem) => void; onCancel: () => void; onError: (text: string) => void;
}) {
  const [kind, setKind] = useState<ChatKind>(item.kind ?? 'task');
  const [title, setTitle] = useState(item.title);
  const [detail, setDetail] = useState(item.detail);
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      onSaved((await api.edit(item.id, { kind, title, detail })).item);
    } catch (err) {
      onError((err as Error).message);
      setSaving(false);
    }
  }
  return (
    <form className="inbox-edit" onSubmit={e => void submit(e)}>
      <div className="segmented" role="group" aria-label="類型">
        {KINDS.map(k => <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>)}
      </div>
      <label className="sr-only" htmlFor={`t-${item.id}`}>標題</label>
      <input id={`t-${item.id}`} className="input" value={title} maxLength={120} required onChange={e => setTitle(e.target.value)} />
      <label className="sr-only" htmlFor={`d-${item.id}`}>細節</label>
      <textarea id={`d-${item.id}`} className="input inbox-textarea" value={detail} maxLength={1000} rows={3}
        placeholder="補充細節（可留空）" onChange={e => setDetail(e.target.value)} />
      {item.status === 'posted' ? <p className="hint">白板上的便利貼會一起更新。</p> : null}
      <div className="inbox-actions">
        <button className="btn btn-sm btn-primary" disabled={saving || !title.trim()}>儲存</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>取消</button>
      </div>
    </form>
  );
}

function SourceMessages({ api, itemId }: { api: ChatApi; itemId: string }) {
  const [messages, setMessages] = useState<SourceMessage[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.source(itemId).then(r => { if (live) setMessages(r.messages); }, e => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [api, itemId]);
  if (error) return <p className="inbox-source-note">{error}</p>;
  if (!messages) return <p className="inbox-source-note">載入原文…</p>;
  return (
    <ol className="inbox-source">
      {messages.map((m, i) => (
        <li key={i} className={m.linked ? 'is-linked' : undefined}>
          <span className="inbox-source-time">{taipei(m.at)}</span>
          <strong>{m.speaker}</strong>
          <span className="inbox-source-body">{m.kind === 'text' ? m.body : m.kind === 'media' ? '［圖片或檔案］' : m.body}</span>
          {m.url ? <a href={m.url} target="_blank" rel="noreferrer">在 Discord 開啟</a> : null}
        </li>
      ))}
    </ol>
  );
}

function SourcesPanel({ api, sources, onChanged, onToast }: {
  api: ChatApi; sources: ChatSource[]; onChanged: () => void; onToast: (t: Toast) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return onToast({ text: '檔案超過 2 MB，請在 LINE 選比較短的期間再匯出。', error: true });
    setUploading(true);
    try {
      const r = await api.uploadLine(await file.text());
      const range = r.firstDay && r.lastDay ? `（${shortDay(r.firstDay)}–${shortDay(r.lastDay)}）` : '';
      onToast({
        text: r.repeated
          ? `這份「${r.label}」之前已經上傳過了。`
          : `已匯入「${r.label}」${range}新訊息 ${r.inserted} 則。yui貓整理好會放進來。`,
      });
      onChanged();
    } catch (err) {
      onToast({ text: (err as Error).message, error: true });
    } finally {
      setUploading(false);
    }
  }
  async function retry(source: ChatSource) {
    try {
      const r = await api.retry(source.id);
      onToast({ text: r.requeued ? `已重新排入 ${r.requeued} 則訊息。` : '沒有需要重試的訊息。' });
      onChanged();
    } catch (err) {
      onToast({ text: (err as Error).message, error: true });
    }
  }
  return (
    <aside className="inbox-side" aria-label="聊天來源">
      <section className="inbox-card">
        <h2>聊天來源</h2>
        {sources.length === 0 ? <p className="muted">還沒有來源。上傳 LINE 聊天記錄，或請組長在 Discord 用 /link-team 綁定頻道。</p> : (
          <ul className="inbox-sources">
            {sources.map(s => (
              <li key={s.id}>
                <span className={`inbox-dot ${s.failed ? 'is-failed' : s.pending || s.running ? 'is-busy' : ''}`} aria-hidden="true" />
                <div>
                  <strong>{sourceName({ kind: s.kind, label: s.label })}</strong>
                  <span className="muted">
                    {s.failed ? `${s.failed} 則整理失敗` : s.pending || s.running ? `整理中，還有 ${s.pending + s.running} 則` : '都整理好了'}
                    {s.lastMessageAt ? ` · 最新 ${taipei(s.lastMessageAt)}` : ''}
                  </span>
                </div>
                {s.failed ? <button className="btn btn-sm" onClick={() => void retry(s)}>重試</button> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <DiscordCard api={api} onChanged={onChanged} onToast={onToast} />
      <section className="inbox-card">
        <h2>匯入 LINE 聊天記錄</h2>
        <ol className="inbox-steps">
          <li>LINE 群組右上角 ≡ → 設定</li>
          <li>「傳送聊天記錄」，存成 .txt</li>
          <li>在這裡上傳</li>
        </ol>
        <input ref={fileRef} type="file" accept=".txt,text/plain" hidden onChange={e => void upload(e)} />
        <button className="btn btn-primary inbox-upload" disabled={uploading} onClick={() => fileRef.current?.click()}>
          {uploading ? '上傳中…' : '選擇 .txt 檔'}
        </button>
        <p className="hint">只會留下和專案有關的內容。密碼、金鑰、身分證、卡號會先遮掉。重複上傳同一段不會重複匯入。</p>
      </section>
    </aside>
  );
}

/** 已用 /link-team 綁定的 Discord 頻道：管理員可以打開或關掉「讀進收件匣」。 */
function DiscordCard({ api, onChanged, onToast }: { api: ChatApi; onChanged: () => void; onToast: (t: Toast) => void }) {
  const [state, setState] = useState<{ canManage: boolean; channels: DiscordChannel[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => api.discord().then(setState).catch(() => setState({ canManage: false, channels: [] })), [api]);
  useEffect(() => { void load(); }, [load]);
  async function toggle(c: DiscordChannel) {
    setBusy(c.channelId);
    try {
      await api.setDiscord(c.channelId, !c.enabled);
      onToast({ text: c.enabled ? '已停止讀取這個頻道。已經整理好的內容會留著。' : '已打開。yui貓會讀最近 3 天的訊息，之後每 5 分鐘看一次。' });
      await load();
      onChanged();
    } catch (err) {
      onToast({ text: (err as Error).message, error: true });
    } finally {
      setBusy(null);
    }
  }
  if (!state) return null;
  return (
    <section className="inbox-card">
      <h2>Discord 頻道</h2>
      {state.channels.length === 0 ? (
        <p className="muted">還沒有綁定的頻道。請組長在要讀的 Discord 頻道輸入 <code>/link-team</code>，貼上這一組白板的網址。</p>
      ) : (
        <ul className="inbox-sources">
          {state.channels.map((c, i) => (
            <li key={c.channelId}>
              <span className={`inbox-dot ${c.enabled ? '' : 'is-off'}`} aria-hidden="true" />
              <div>
                <strong><a href={c.url} target="_blank" rel="noreferrer">{c.label ?? `綁定的頻道 ${i + 1}`}</a></strong>
                <span className="muted">{c.enabled ? '讀進收件匣中' : '沒有讀取'}</span>
              </div>
              {state.canManage ? (
                <button className="btn btn-sm" disabled={busy === c.channelId} onClick={() => void toggle(c)}>
                  {c.enabled ? '停止' : '開始讀取'}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="hint">{state.canManage
        ? '只會讀你打開的頻道。新打開的頻道從最近 3 天開始讀，閒聊會被略過。'
        : '只有這一組的管理員可以開關頻道。'}</p>
    </section>
  );
}
