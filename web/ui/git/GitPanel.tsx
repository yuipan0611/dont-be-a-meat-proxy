import { useMemo, useState } from 'react';
import type { GitSnapshot } from '../types.ts';
import { layoutGit, type Coat } from './lanes.ts';

const ROW = 26, TOP = 30, LANE = 22, LEFT = 18;
const rowY = (row: number) => TOP + row * ROW + ROW / 2;
const laneX = (lane: number) => LEFT + lane * LANE;

function furStyle(coat: Coat) {
  return {
    backgroundColor: coat.fur,
    backgroundImage: coat.stripe ? `repeating-linear-gradient(174deg, transparent 0 12px, ${coat.stripe} 12px 16px, transparent 16px 26px)` : undefined,
  };
}

const ago = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' });
};

export function GitPanel({ git }: { git: GitSnapshot | null }) {
  const layout = useMemo(() => (git?.available ? layoutGit(git.commits, git.branches, git.defaultBranch) : null), [git]);
  const [picked, setPicked] = useState<string | null>(null);
  const selected = picked ?? layout?.arms.at(-1)?.branch ?? null;

  if (!git) return <aside className="panel" aria-label="提交紀錄"><div className="panel-head"><h2>提交紀錄</h2></div><p className="empty" style={{ padding: 14 }}>讀取中…</p></aside>;
  if (!layout || layout.commits.length === 0)
    return <aside className="panel" aria-label="提交紀錄"><div className="panel-head"><h2>提交紀錄</h2></div><p className="empty" style={{ padding: 14 }}>{git.message ?? '這次建置沒有附上 Git 歷史。'}</p></aside>;

  const height = TOP + layout.commits.length * ROW + 24;
  const textLeft = LEFT + layout.lanes * LANE + 4;
  const arm = layout.arms.find((a) => a.branch === selected);
  const tip = arm ? layout.commits[arm.tipRow] : undefined;

  return (
    <aside className="panel" aria-label="提交紀錄">
      <div className="panel-head">
        <h2>提交紀錄</h2>
        <span className="muted" style={{ fontSize: 12 }}>{git.repo}</span>
      </div>
      <div className="panel-body">
        <div className="git-scroll" style={{ height }}>
          <svg width={textLeft} height={height} style={{ position: 'absolute', left: 0, top: 0 }} aria-hidden="true">
            {layout.arms.filter((a) => a.join).map((a) => {
              const x1 = laneX(a.lane), y1 = rowY(a.endRow) + 8, x2 = laneX(a.join!.lane), y2 = rowY(a.join!.row) - 6;
              return <path key={a.branch} d={`M${x1} ${y1} C${x1} ${y2}, ${x2} ${y1 + 6}, ${x2} ${y2}`} fill="none" stroke="var(--paw-link)" strokeWidth={1.6} strokeLinecap="round" opacity={a.branch === selected ? 1 : 0.6} />;
            })}
          </svg>
          {layout.arms.map((a) => {
            const on = a.branch === selected;
            const top = rowY(a.tipRow) - 8;
            const bottom = a.open ? height - 6 : rowY(a.endRow) + 9;
            return (
              <div key={a.branch} style={{ opacity: on ? 1 : 0.55 }}>
                <div aria-hidden="true" style={{ position: 'absolute', left: laneX(a.lane) - 8, top, width: 16, height: bottom - top, borderRadius: a.open ? 0 : '0 0 8px 8px', boxShadow: 'inset 0 0 0 1.2px rgba(92,80,74,.35)', ...furStyle(a.coat) }} />
                <button
                  aria-label={`${a.coat.name}：${a.branch}`}
                  aria-pressed={on}
                  onClick={() => setPicked(a.branch)}
                  style={{ position: 'absolute', left: laneX(a.lane) - 11, top: top - 16, width: 22, height: 20, border: 0, padding: '4px 0 0', borderRadius: '50% 50% 42% 42%', display: 'flex', justifyContent: 'center',
                    boxShadow: on ? '0 0 0 2px #fff, 0 0 0 3.5px var(--accent)' : 'inset 0 0 0 1.2px rgba(92,80,74,.35)', ...furStyle(a.coat), backgroundImage: undefined }}
                >
                  <span style={{ width: 9, height: 7, borderRadius: '50%', background: a.coat.pad }} />
                </button>
              </div>
            );
          })}
          {layout.commits.map((c) => {
            const on = c.branch === selected;
            return (
              <div key={c.hash}>
                <span aria-hidden="true" style={{ position: 'absolute', left: laneX(c.lane) - 4, top: rowY(c.row) - 4, width: 8, height: 8, borderRadius: '50%', background: '#fffdf8', boxShadow: '0 0 0 1.4px var(--paw-line)', opacity: on ? 1 : 0.7 }} />
                <button className={`git-row ${on ? 'on' : ''}`} style={{ left: textLeft, top: rowY(c.row) - ROW / 2 }} title={`${c.hash.slice(0, 7)} · ${c.author}`} onClick={() => c.branch && setPicked(c.branch)}>
                  {c.refs.map((r) => <span key={r} className={`git-ref ${r === selected ? 'on' : ''}`}>{r}</span>)}
                  <span className="t">{c.subject}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {arm && tip && (
        <div className="git-card" aria-live="polite">
          <div className="head"><span className="coat-dot" style={{ background: arm.coat.fur }} /><span>{arm.branch}</span></div>
          <span className="label">最新提交</span>
          <span className="subject">{tip.subject}</span>
          <span className="meta">{tip.hash.slice(0, 7)} · {tip.author} · {ago(tip.date)}</span>
        </div>
      )}
    </aside>
  );
}
