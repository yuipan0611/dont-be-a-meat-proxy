import type { LaidCommit, GitLayout, Coat } from './lanes.ts';
import type { Badge } from './contract.ts';
import { ARM_W, COLS, DOT, PAW_H, ROW_H, TABLE_W, type GitGeometry } from './geometry.ts';

const stripes = (c: Coat) => (c.stripe ? `repeating-linear-gradient(176deg, transparent 0 14px, ${c.stripe} 14px 19px, transparent 19px 30px)` : undefined);
const two = (n: number) => String(n).padStart(2, '0');
export const commitTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

function RefBadge({ b, coat }: { b: Badge; coat?: Coat }) {
  if (b.kind === 'tag') return <span className="ref-badge tag" title={`標籤 ${b.name}`}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M3 12V3h9l9 9-9 9z" /><circle cx="8" cy="8" r="1.5" /></svg>{b.name}</span>;
  const label = b.local ? b.name : `${b.remotes[0]}/${b.name}`;
  const rest = b.local ? b.remotes : b.remotes.slice(1);
  return (
    <span className={`ref-badge ${b.local ? 'local' : 'remote'}`} title={b.local ? `本機分支 ${b.name}${b.remotes.length ? `，遠端 ${b.remotes.join('、')} 也在這裡` : ''}` : `遠端分支 ${label}`}>
      <i style={{ background: coat?.fur ?? 'var(--faint)' }} />
      <b>{label}</b>
      {rest.map((r) => <em key={r}>{r}</em>)}
    </span>
  );
}

/** The cat-arm tree plus Git Graph's columns, drawn in board (world) coordinates so they pan and zoom with everything else. */
export function GitTree({ layout, geo, badges, head, selectedBranch, selectedCommit, dropTarget, onPickBranch, onPickCommit }: {
  layout: GitLayout;
  geo: GitGeometry;
  badges: Map<string, Badge[]>;
  head?: string;
  selectedBranch: string | null;
  selectedCommit: string | null;
  dropTarget: string | null;
  onPickBranch: (branch: string) => void;
  onPickCommit: (c: LaidCommit) => void;
}) {
  const bottom = geo.bounds.y + geo.bounds.h - 20;
  const coatOf = new Map(layout.arms.map((a) => [a.branch, a.coat]));
  const dim = (branch: string) => (selectedBranch && branch !== selectedBranch ? 0.82 : 1);
  const headerTop = geo.rowY(0) - ROW_H / 2 - PAW_H - 6;
  return (
    <>
      <svg className="edges" aria-hidden="true">
        {layout.merges.map((m) => {
          const d = geo.merge(m);
          const coat = coatOf.get(m.branch);
          return d && coat ? <path key={`${m.from}>${m.to}`} d={d} fill="none" stroke={coat.fur} strokeWidth={ARM_W} strokeLinejoin="round" opacity={dim(m.branch)} /> : null;
        })}
        {layout.arms.map((a) => {
          const d = geo.elbow(a);
          return d ? <path key={a.branch} d={d} fill="none" stroke={a.coat.fur} strokeWidth={ARM_W} strokeLinejoin="round" opacity={dim(a.branch)} /> : null;
        })}
      </svg>
      {layout.arms.map((a) => {
        const x = geo.armX(a.lane);
        const top = geo.rowY(a.tipRow) - ROW_H / 2;
        const end = a.open ? bottom : geo.rowY(a.endRow) + (a.join ? 0 : ROW_H / 2);
        const on = a.branch === selectedBranch;
        return (
          <div key={a.branch} style={{ opacity: dim(a.branch) }}>
            <div aria-hidden="true" style={{ position: 'absolute', left: x - ARM_W / 2, top, width: ARM_W, height: Math.max(0, end - top), borderRadius: a.open || a.join ? 0 : `0 0 ${ARM_W / 2}px ${ARM_W / 2}px`,
              backgroundColor: a.coat.fur, backgroundImage: stripes(a.coat), boxShadow: 'inset 0 0 0 1.4px rgba(92,80,74,.4)' }} />
            {a.named && (a.mergedRow === null || a.mergedRow > a.tipRow) && (
              <button className="paw" aria-label={`${a.coat.name}的掌尖：${a.branch} 最新提交`} aria-pressed={on} onClick={() => onPickBranch(a.branch)}
                style={{ left: x - 17, top: top - PAW_H + 4, background: a.coat.fur, boxShadow: on ? '0 0 0 2px #fffdf8, 0 0 0 4px var(--accent)' : undefined }}>
                <span style={{ background: a.coat.pad }} />
              </button>
            )}
          </div>
        );
      })}
      {layout.commits.map((c) => {
        const p = geo.commit.get(c.hash)!;
        const isHead = c.hash === head;
        return (
          <button key={c.hash} data-node-id={`commit:${c.hash}`} className={`commit-dot ${isHead ? 'head' : ''} ${selectedCommit === c.hash ? 'on' : ''} ${dropTarget === `commit:${c.hash}` ? 'drop-target' : ''}`}
            aria-label={`提交 ${c.hash.slice(0, 7)}：${c.subject}${isHead ? '（目前所在）' : ''}`} title={c.subject}
            style={{ left: p.x - DOT / 2, top: p.y - DOT / 2 }} onPointerDown={(e) => e.stopPropagation()} onClick={() => onPickCommit(c)} />
        );
      })}
      <div className="git-head" style={{ left: geo.tableX, top: headerTop, width: TABLE_W, gridTemplateColumns: `${COLS.desc}px ${COLS.date}px ${COLS.author}px ${COLS.hash}px` }} aria-hidden="true">
        <span>說明</span><span>日期</span><span>作者</span><span>提交</span>
      </div>
      {layout.commits.map((c) => {
        const merge = c.parents.length > 1;
        const on = selectedCommit === c.hash;
        return (
          <div key={c.hash} data-node-id={`commit:${c.hash}`} role="button" tabIndex={-1}
            className={`git-row ${merge ? 'merge' : ''} ${on ? 'on' : ''} ${dropTarget === `commit:${c.hash}` ? 'drop-target' : ''}`}
            style={{ left: geo.tableX, top: geo.rowY(c.row) - ROW_H / 2, width: TABLE_W, height: ROW_H, gridTemplateColumns: `${COLS.desc}px ${COLS.date}px ${COLS.author}px ${COLS.hash}px` }}
            onPointerDown={(e) => e.stopPropagation()} onClick={() => onPickCommit(c)}>
            <span className="desc">
              {c.hash === head && <span className="ref-badge head-badge" title="目前 checkout 在這個提交">HEAD</span>}
              {(badges.get(c.hash) ?? []).map((b) => <RefBadge key={`${b.kind}:${b.name}:${b.local}`} b={b} coat={coatOf.get(b.name)} />)}
              <span className="subject">{c.subject}</span>
            </span>
            <span className="date">{commitTime(c.date)}</span>
            <span className="author">{c.author}</span>
            <span className="mono hash">{c.hash.slice(0, 8)}</span>
          </div>
        );
      })}
    </>
  );
}
