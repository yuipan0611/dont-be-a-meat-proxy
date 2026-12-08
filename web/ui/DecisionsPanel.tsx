import { useState } from 'react';
import type { WorkItem } from './types.ts';

const ago = (iso: string) => {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `${Math.max(m, 1)} 分鐘前`;
  if (m < 60 * 24) return `${Math.round(m / 60)} 小時前`;
  return `${Math.round(m / 1440)} 天前`;
};

/** Floating card on the board: what waits on a person. Read-only; answers happen in Discord or the AI workstation. */
export function DecisionsCard({ asks, onOpen }: { asks: WorkItem[]; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <aside className="float-card decisions-card" aria-label="需要你決定" onPointerDown={(e) => e.stopPropagation()}>
      <div className="decisions-head">
        <h2>需要你決定</h2>
        <span className="muted">{asks.length}</span>
        <button className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? '收起' : '展開'}</button>
      </div>
      {open && (
        <>
          {asks.length === 0 && <p className="hint">目前沒有等你決定的事。</p>}
          {asks.slice(0, 3).map((a) => (
            <div className="ask" key={a.id}>
              <span className="from">{a.author} · {ago(a.createdAt)}</span>
              <strong>{a.subject}</strong>
              <p>{a.summary}</p>
              <div className="actions"><button className="btn btn-sm" onClick={() => onOpen(a.id)}>看內容</button></div>
            </div>
          ))}
          <p className="hint">這裡只能看。要核准或退回，請在 Discord 回 yui貓，或在你的 AI 工作站確認。</p>
        </>
      )}
    </aside>
  );
}
