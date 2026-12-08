import { useState } from 'react';
import type { Stage, WorkItem } from './types.ts';
import { STAGE_LABEL } from './board/model.ts';

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export function ActivityView({ items, openId, onOpen }: { items: WorkItem[]; openId: string | null; onOpen: (id: string) => void }) {
  const [filter, setFilter] = useState<Stage | 'all'>('all');
  const shown = filter === 'all' ? items : items.filter((i) => i.stage === filter);
  const open = items.find((i) => i.id === openId) ?? shown[0];
  return (
    <div className="workspace">
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label className="hint" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          顯示
          <select className="input" style={{ height: 30, fontSize: 13 }} value={filter} onChange={(e) => setFilter(e.target.value as Stage | 'all')}>
            <option value="all">全部</option>
            {(Object.keys(STAGE_LABEL) as Stage[]).map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
          </select>
          <span>{shown.length} 筆，最近 100 筆回報</span>
        </label>
        <div className="list">
          {shown.length === 0 && <p className="empty" style={{ padding: 16 }}>這個分類目前沒有紀錄。</p>}
          {shown.map((i) => (
            <button key={i.id} className="row" aria-pressed={open?.id === i.id} onClick={() => onOpen(i.id)}>
              <strong style={{ fontWeight: 500, color: 'var(--ink)' }}>{i.subject}</strong>
              <span className={`tag tag-${i.kind === 'decision' ? 'decision' : i.stage}`}>{i.kind === 'decision' ? '待決定' : STAGE_LABEL[i.stage]}</span>
              <span className="sub">{i.author} · {when(i.createdAt)} · {i.summary}</span>
            </button>
          ))}
        </div>
      </div>
      {open && (
        <aside className="detail" aria-label="紀錄內容">
          <span className={`tag tag-${open.stage}`}>{STAGE_LABEL[open.stage]}</span>
          <h2 style={{ marginTop: 8 }}>{open.subject}</h2>
          <p className="hint">{open.author} · {when(open.createdAt)}</p>
          <h3>摘要</h3><p>{open.summary}</p>
          {open.unfinished.length > 0 && (<><h3>還沒完成</h3><ul style={{ margin: 0, paddingLeft: 18 }}>{open.unfinished.map((u) => <li key={u}>{u}</li>)}</ul></>)}
          <h3>測試</h3><p>{open.verification}</p>
          {open.links.length > 0 && (<><h3>連結</h3>{open.links.map((l) => <div key={l}><a href={l} target="_blank" rel="noreferrer">{l.replace('https://github.com/', '')}</a></div>)}</>)}
          <h3>原文</h3><pre>{open.text}</pre>
        </aside>
      )}
    </div>
  );
}
