import type { LaidCommit, GitLayout, Coat } from './lanes.ts';
import { ARM_W, DOT, PAW_H, ROW_H, type GitGeometry } from './geometry.ts';

const stripes = (c: Coat) => (c.stripe ? `repeating-linear-gradient(176deg, transparent 0 18px, ${c.stripe} 18px 25px, transparent 25px 40px)` : undefined);

/** The cat-arm tree, drawn in board (world) coordinates so it pans and zooms with everything else. */
export function GitTree({ layout, geo, selectedBranch, selectedCommit, dropTarget, onPickBranch, onPickCommit }: {
  layout: GitLayout;
  geo: GitGeometry;
  selectedBranch: string | null;
  selectedCommit: string | null;
  dropTarget: string | null;
  onPickBranch: (branch: string) => void;
  onPickCommit: (c: LaidCommit) => void;
}) {
  const bottom = geo.bounds.y + geo.bounds.h - 20;
  const pillX = geo.armX(layout.lanes - 1) + ARM_W / 2 + 28;
  return (
    <>
      <svg className="edges" aria-hidden="true">
        {layout.arms.map((a) => {
          const d = geo.elbow(a);
          return d ? <path key={a.branch} d={d} fill="none" stroke={a.coat.fur} strokeWidth={ARM_W} strokeLinejoin="round" opacity={selectedBranch && a.branch !== selectedBranch ? 0.82 : 1} /> : null;
        })}
      </svg>
      {layout.arms.map((a) => {
        const x = geo.armX(a.lane);
        const top = geo.rowY(a.tipRow) - ROW_H / 2;
        const end = a.open ? bottom : geo.rowY(a.endRow) + (a.join ? 0 : ROW_H / 2);
        const on = a.branch === selectedBranch;
        return (
          <div key={a.branch} style={{ opacity: selectedBranch && !on ? 0.82 : 1 }}>
            <div aria-hidden="true" style={{ position: 'absolute', left: x - ARM_W / 2, top, width: ARM_W, height: Math.max(0, end - top), borderRadius: a.open || a.join ? 0 : `0 0 ${ARM_W / 2}px ${ARM_W / 2}px`,
              backgroundColor: a.coat.fur, backgroundImage: stripes(a.coat), boxShadow: 'inset 0 0 0 1.4px rgba(92,80,74,.4)' }} />
            <button className="paw" aria-label={`${a.coat.name}的掌尖：${a.branch} 最新提交`} aria-pressed={on} onClick={() => onPickBranch(a.branch)}
              style={{ left: x - 26, top: top - PAW_H + 6, background: a.coat.fur, boxShadow: on ? '0 0 0 2px #fffdf8, 0 0 0 4px var(--accent)' : undefined }}>
              <span style={{ background: a.coat.pad }} />
            </button>
            <button className={`git-pill ${on ? 'on' : ''}`} style={{ left: pillX, top: top - PAW_H + 6 }} onClick={() => onPickBranch(a.branch)}>
              <span style={{ background: a.coat.fur }} />{a.branch}
            </button>
          </div>
        );
      })}
      {layout.commits.map((c) => {
        const p = geo.commit.get(c.hash)!;
        return (
          <button key={c.hash} data-node-id={`commit:${c.hash}`} className={`commit-dot ${selectedCommit === c.hash ? 'on' : ''} ${dropTarget === `commit:${c.hash}` ? 'drop-target' : ''}`}
            aria-label={`提交 ${c.hash.slice(0, 7)}：${c.subject}`} title={c.subject}
            style={{ left: p.x - DOT / 2, top: p.y - DOT / 2 }} onPointerDown={(e) => e.stopPropagation()} onClick={() => onPickCommit(c)} />
        );
      })}
    </>
  );
}
