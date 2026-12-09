import { useMemo, useState } from 'react';
import type { Architecture } from './types.ts';
import { InfiniteCanvas } from './board/InfiniteCanvas.tsx';
import { linkPath } from './board/model.ts';
import type { Rect } from './board/viewport.ts';

const W = 240, H = 112;

export function ArchitectureView({ map }: { map: Architecture | null }) {
  const [selected, setSelected] = useState<string | null>(null);
  const rects = useMemo(() => new Map((map?.nodes ?? []).map((n) => [n.id, { x: n.x, y: n.y, w: W, h: H } as Rect])), [map]);
  const list = useMemo(() => [...rects.values()], [rects]);
  if (!map) return <p className="empty" style={{ padding: 24 }}>讀取架構中…</p>;
  const node = map.nodes.find((n) => n.id === selected);
  return (
    <div className="workspace">
      <InfiniteCanvas
        label="系統架構"
        rects={list}
        onBackgroundDown={() => setSelected(null)}
        world={() => (
          <>
            <svg className="edges" aria-hidden="true">
              {map.edges.map((e) => {
                const a = rects.get(e.from), b = rects.get(e.to);
                return a && b ? <path key={e.id} className="line refs" d={linkPath(a, b).d} style={{ strokeDasharray: 'none' }} /> : null;
              })}
            </svg>
            {map.edges.map((e) => {
              const a = rects.get(e.from), b = rects.get(e.to);
              if (!a || !b || !e.label) return null;
              const { mid } = linkPath(a, b);
              return <span key={e.id} className="edge-label refs" style={{ left: mid.x, top: mid.y }}>{e.label}</span>;
            })}
            {map.nodes.map((n) => (
              <button key={n.id} className={`card ${selected === n.id ? 'selected' : ''}`} style={{ left: n.x, top: n.y, width: W, height: H, textAlign: 'left', cursor: 'pointer' }}
                onPointerDown={(e) => e.stopPropagation()} onClick={() => setSelected(n.id)}>
                <span className="card-name">{n.name}</span>
                <span className="card-task muted" style={{ fontSize: 12, fontFamily: 'var(--mono)' }}>{n.technical}</span>
                <span style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--muted)', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{n.description}</span>
              </button>
            ))}
          </>
        )}
      />
      <aside className="detail" aria-label="零件說明">
        {node ? (
          <>
            <h2>{node.name}</h2>
            <p className="hint">{node.technical}</p>
            <h3>它做什麼</h3><p>{node.description}</p>
            {node.paths && node.paths.length > 0 && (<><h3>程式在哪</h3>{node.paths.map((p) => <div key={p} style={{ font: '12px var(--mono)' }}>{p}</div>)}</>)}
            {node.deployment && (<><h3>部署狀態</h3><p>{node.deployment}</p></>)}
          </>
        ) : (
          <>
            <h2>{map.project ?? '系統架構'}</h2>
            <p style={{ marginTop: 8 }}>{map.description}</p>
            <p className="hint" style={{ marginTop: 12 }}>點一張卡看它負責什麼、程式放在哪裡。</p>
          </>
        )}
      </aside>
    </div>
  );
}
