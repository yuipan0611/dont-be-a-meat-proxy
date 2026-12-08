import type { WorkItem } from './types.ts';

const ago = (iso: string) => {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `${Math.max(m, 1)} 分鐘前`;
  if (m < 60 * 24) return `${Math.round(m / 60)} 小時前`;
  return `${Math.round(m / 1440)} 天前`;
};

export function DecisionsPanel({ asks, onOpen }: { asks: WorkItem[]; onOpen: (id: string) => void }) {
  return (
    <aside className="decisions" aria-label="需要你決定">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <h2>需要你決定</h2>
        <span className="muted" style={{ fontSize: 13 }}>{asks.length}</span>
      </div>
      {asks.length === 0 && <p className="empty">目前沒有等你決定的事。</p>}
      {asks.slice(0, 8).map((a) => (
        <div className="ask" key={a.id}>
          <span className="from">{a.author} · {ago(a.createdAt)}</span>
          <strong>{a.subject}</strong>
          <p>{a.summary}</p>
          <div className="actions">
            <button className="btn btn-sm" onClick={() => onOpen(a.id)}>看內容</button>
          </div>
        </div>
      ))}
      <p className="hint">這裡只能看。要核准或退回，請在 Discord 回 yui貓，或在你的 AI 工作站確認。</p>
    </aside>
  );
}
