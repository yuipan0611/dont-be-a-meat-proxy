import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { DecisionDraft, GitSnapshot, WorkItem } from '../types.ts';
import { layoutGit, type LaidCommit } from '../git/lanes.ts';
import { gitGeometry, LANE_W, TABLE_W } from '../git/geometry.ts';
import { badgesByCommit, viewSnapshot, type GitView } from '../git/contract.ts';
import { GitTree } from '../git/GitTree.tsx';
import { DecisionsCard } from '../DecisionsPanel.tsx';
import { InfiniteCanvas, type CanvasApi } from './InfiniteCanvas.tsx';
import {
  addFrame, addLink, addNote, agentCards, canLink, cardRects, FRAME_H, FRAME_W, linkPath, moveCard, nextFramePosition, nextFrameTitle, notesInFrame,
  NOTE_H, NOTE_W, parseBoard, removeFrame, removeLink, resizeFrame, removeNote, STAGE_LABEL, updateFrame, updateNote, type BoardState, type LinkKind, type NoteColor,
} from './model.ts';
import { boundsOf, type Point, type Rect } from './viewport.ts';
import { deleteImage, frameSizeFor, loadImage, saveImage } from './images.ts';

/** A frame's design image, read from this browser's storage. */
function FrameImage({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true, made: string | null = null;
    loadImage(id).then((blob) => { if (alive && blob) { made = URL.createObjectURL(blob); setUrl(made); } }, () => {});
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [id]);
  return url ? <img className="frame-image" src={url} alt="" draggable={false} /> : <div className="frame-image empty">圖片只存在原本放的那台瀏覽器</div>;
}

const LEGACY_KEY = 'hub-board:v1';
function loadBoard(key: string): BoardState {
  const own = localStorage.getItem(key);
  if (own !== null) return parseBoard(own);
  // One-time move of the pre-v2 shared board into the first board opened.
  const legacy = localStorage.getItem(LEGACY_KEY);
  if (legacy !== null) localStorage.removeItem(LEGACY_KEY);
  return parseBoard(legacy);
}
const FIT_INSET = { top: 196, right: 290, bottom: 72, left: 40 };
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

type Drag = { id: string; pointer: number; start: Point; origin: Point; moved: boolean; carry: string[]; from: Point };
type Connect = { from: string; to: Point; over: string | null };
type Pending = { from: string; to: string; at: Point };

export { boardStorageKey } from './model.ts';

export function BoardView({ storageKey, items, git, asks, drafts, bg, onOpenItem, onLoadMore }: { storageKey: string; items: WorkItem[]; git: GitSnapshot | null; asks: WorkItem[]; drafts: DecisionDraft[]; bg: 'white' | 'paper'; onOpenItem: (id: string) => void; onLoadMore?: () => void }) {
  const [tool, setTool] = useState<'select' | 'connect'>('select');
  const [view, setView] = useState<GitView>({ branch: null, remotes: true });
  const shown = useMemo(() => (git?.available ? viewSnapshot(git, view) : null), [git, view]);
  const layout = useMemo(() => (shown && shown.commits.length ? layoutGit(shown.commits, shown.branches, shown.defaultBranch) : null), [shown]);
  const badges = useMemo(() => badgesByCommit(shown?.refs ?? []), [shown]);
  const allBranches = useMemo(() => [...new Set((git?.refs ?? []).filter((r) => (r.kind === 'local' || r.kind === 'remote') && r.name !== 'HEAD').map((r) => r.name))].sort(), [git]);
  const geo = useMemo(() => (layout ? gitGeometry(layout, { x: -(layout.lanes * LANE_W + TABLE_W + 140), y: 0 }) : null), [layout]);
  const [branch, setBranch] = useState<string | null>(null);
  const [commit, setCommit] = useState<LaidCommit | null>(null);
  const shownBranch = branch ?? layout?.arms.filter((a) => a.named).at(-1)?.branch ?? null;
  const shownCommit = commit ?? (layout && shownBranch ? layout.commits.find((c) => c.refs.includes(shownBranch)) ?? null : null);
  const [board, setBoard] = useState<BoardState>(() => loadBoard(storageKey));
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedLink, setSelectedLink] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [connect, setConnect] = useState<Connect | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const apiRef = useRef<CanvasApi | null>(null);

  useEffect(() => { localStorage.setItem(storageKey, JSON.stringify(board)); }, [board, storageKey]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2400); return () => clearTimeout(t); }, [toast]);

  const cards = useMemo(() => agentCards(items), [items]);
  const rects = useMemo(() => {
    const map = new Map<string, Rect & { kind: string }>();
    for (const r of cardRects(cards, board)) map.set(r.id, { ...r, kind: 'card' });
    for (const f of board.frames) map.set(f.id, { x: f.x, y: f.y, w: f.w, h: f.h, kind: 'frame' });
    for (const n of board.notes) map.set(n.id, { x: n.x, y: n.y, w: NOTE_W, h: NOTE_H, kind: 'note' });
    if (geo) for (const [hash, p] of geo.commit) map.set(`commit:${hash}`, { x: p.x - 6, y: p.y - 6, w: 12, h: 12, kind: 'commit' });
    if (drag?.moved) {
      const r = map.get(drag.id);
      if (r) map.set(drag.id, { ...r, x: drag.origin.x, y: drag.origin.y });
      const dx = drag.origin.x - drag.from.x, dy = drag.origin.y - drag.from.y;
      for (const id of drag.carry) { const c = map.get(id); if (c) map.set(id, { ...c, x: c.x + dx, y: c.y + dy }); }
    }
    return map;
  }, [cards, board, drag]);
  const rectList = useMemo(() => [...[...rects.values()].filter((r) => r.kind !== 'commit'), ...(geo ? [{ ...geo.bounds, kind: 'git' }] : [])], [rects, geo]);

  // Connecting: follow the pointer anywhere on the page until it is released.
  useEffect(() => {
    if (!connect) return;
    const over = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest('[data-node-id]') as HTMLElement | null)?.dataset.nodeId ?? null;
    const move = (e: PointerEvent) => {
      const api = apiRef.current;
      if (!api) return;
      const target = over(e.clientX, e.clientY);
      setConnect((c) => (c ? { ...c, to: api.toWorld(e.clientX, e.clientY), over: target && target !== c.from ? target : null } : c));
    };
    const up = (e: PointerEvent) => {
      const api = apiRef.current;
      const target = over(e.clientX, e.clientY);
      setConnect(null);
      if (!api || !target) return;
      const check = canLink(board, connect.from, target);
      if (!check.ok) { if (target !== connect.from) setToast(check.reason); return; }
      if (target.startsWith('commit:')) { setBoard((b) => addLink(b, connect.from, target, 'refs', newId('link'))); return; }
      setPending({ from: connect.from, to: target, at: api.toWorld(e.clientX, e.clientY) });
    };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setConnect(null); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', esc); };
  }, [connect?.from, board]); // eslint-disable-line react-hooks/exhaustive-deps

  function startDrag(e: ReactPointerEvent<HTMLElement>, id: string) {
    if (e.button !== 0 || editing === id) return;
    if (tool === 'connect') { setSelected(id); startConnect(e, id); return; }
    e.stopPropagation();
    setSelected(id);
    setSelectedLink(null);
    setPending(null);
    const r = rects.get(id);
    if (!r) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const frame = board.frames.find((f) => f.id === id);
    setDrag({ id, pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin: { x: r.x, y: r.y }, from: { x: r.x, y: r.y }, moved: false, carry: frame ? notesInFrame(board, frame) : [] });
  }
  function moveDrag(e: ReactPointerEvent<HTMLElement>) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const zoom = apiRef.current?.viewport.zoom ?? 1;
    const dx = (e.clientX - drag.start.x) / zoom, dy = (e.clientY - drag.start.y) / zoom;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    setDrag({ ...drag, start: { x: e.clientX, y: e.clientY }, origin: { x: drag.origin.x + dx, y: drag.origin.y + dy }, moved: true });
  }
  function endDrag(e: ReactPointerEvent<HTMLElement>) {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (drag.moved) {
      const note = board.notes.find((n) => n.id === drag.id);
      const frame = board.frames.find((f) => f.id === drag.id);
      const at = { x: Math.round(drag.origin.x), y: Math.round(drag.origin.y) };
      const dx = at.x - drag.from.x, dy = at.y - drag.from.y;
      setBoard((b) => {
        if (note) return updateNote(b, drag.id, at);
        if (!frame) return moveCard(b, drag.id, drag.origin);
        let next = updateFrame(b, drag.id, at);
        for (const id of drag.carry) { const n = next.notes.find((x) => x.id === id); if (n) next = updateNote(next, id, { x: Math.round(n.x + dx), y: Math.round(n.y + dy) }); }
        return next;
      });
    }
    setDrag(null);
  }
  function startConnect(e: ReactPointerEvent<HTMLElement>, from: string) {
    e.stopPropagation();
    e.preventDefault();
    const api = apiRef.current;
    if (!api) return;
    setPending(null);
    setConnect({ from, to: api.toWorld(e.clientX, e.clientY), over: null });
  }
  function finishLink(kind: LinkKind) {
    if (!pending) return;
    setBoard((b) => addLink(b, pending.from, pending.to, kind, newId('link')));
    setPending(null);
  }
  function newNote() {
    const c = apiRef.current?.center() ?? { x: 0, y: 0 };
    const colors: NoteColor[] = ['yellow', 'green', 'blue', 'pink', 'violet'];
    const note = { id: newId('note'), text: '', color: colors[board.notes.length % colors.length], x: Math.round(c.x - NOTE_W / 2), y: Math.round(c.y - NOTE_H / 2) };
    setBoard((b) => addNote(b, note));
    setSelected(note.id);
    setEditing(note.id);
  }
  function newFrame() {
    const at = nextFramePosition(board, boundsOf(rectList));
    const frame = { id: newId('frame'), title: nextFrameTitle(board), x: at.x, y: at.y, w: FRAME_W, h: FRAME_H };
    setBoard((b) => addFrame(b, frame));
    setSelected(frame.id);
    setEditing(frame.id);
    apiRef.current?.reveal({ x: frame.x, y: frame.y, w: frame.w, h: frame.h });
  }
  async function putImage(frameId: string, file: File | undefined) {
    if (!file) return;
    const old = board.frames.find((f) => f.id === frameId)?.image;
    const id = newId('img');
    try {
      const dims = await saveImage(id, file);
      setBoard((b) => { const withImage = updateFrame(b, frameId, { image: id }); return dims ? resizeFrame(withImage, frameId, frameSizeFor(dims)) : withImage; });
      if (old) void deleteImage(old);
    } catch (err) { setToast(err instanceof Error ? err.message : '圖片放不進去'); }
  }
  function clearImage(frameId: string) {
    const old = board.frames.find((f) => f.id === frameId)?.image;
    setBoard((b) => updateFrame(b, frameId, { image: undefined }));
    if (old) void deleteImage(old);
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (editing) return;
    if (e.key === 'Escape') { setPending(null); setSelected(null); setSelectedLink(null); }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedLink) { setBoard((b) => removeLink(b, selectedLink)); setSelectedLink(null); e.preventDefault(); }
      else if (selected?.startsWith('note-')) { setBoard((b) => removeNote(b, selected)); setSelected(null); e.preventDefault(); }
      else if (selected?.startsWith('frame-')) { const img = board.frames.find((f) => f.id === selected)?.image; setBoard((b) => removeFrame(b, selected)); if (img) void deleteImage(img); setSelected(null); e.preventDefault(); }
    }
  }

  const ARROWS: Record<string, string> = { 上: 'M12 19V5m-6 6 6-6 6 6', 右: 'M5 12h14m-6-6 6 6-6 6', 下: 'M12 5v14m-6-6 6 6 6-6', 左: 'M19 12H5m6-6-6 6 6 6' };
  const handles = (r: Rect): Array<[string, Point]> => [
    ['上', { x: r.x + r.w / 2, y: r.y - 18 }], ['右', { x: r.x + r.w + 18, y: r.y + r.h / 2 }],
    ['下', { x: r.x + r.w / 2, y: r.y + r.h + 18 }], ['左', { x: r.x - 18, y: r.y + r.h / 2 }],
  ];
  const selRect = selected ? rects.get(selected) : undefined;
  const linkObj = selectedLink ? board.links.find((l) => l.id === selectedLink) : undefined;

  return (
    <InfiniteCanvas
      label="團隊看板"
      fitInset={FIT_INSET} startRect={geo?.bounds}
      bg={bg}
      rects={rectList}
      className={connect || tool === 'connect' ? 'connecting' : ''}
      onBackgroundDown={() => { setSelected(null); setSelectedLink(null); setPending(null); setEditing(null); }}
      onKeyDown={onKey}
      world={(api) => {
        apiRef.current = api;
        return (
          <>
            {layout && geo && (
              <GitTree layout={layout} geo={geo} badges={badges} head={shown?.head} selectedBranch={shownBranch} selectedCommit={shownCommit?.hash ?? null} dropTarget={connect?.over ?? null}
                onPickBranch={(b) => { setBranch(b); setCommit(null); }} onPickCommit={(c) => { setCommit(c); if (c.branch) setBranch(c.branch); }} />
            )}
            {board.frames.map((f) => {
              const r = rects.get(f.id)!;
              const empty = !board.notes.some((n) => { const nr = rects.get(n.id)!; const cx = nr.x + NOTE_W / 2, cy = nr.y + NOTE_H / 2; return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h; });
              return (
                <section key={f.id} data-node-id={f.id} aria-label={`設計版本 ${f.title}`}
                  className={`frame ${selected === f.id ? 'selected' : ''} ${connect?.over === f.id ? 'drop-target' : ''}`}
                  style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
                  onPointerDown={(e) => startDrag(e, f.id)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
                  onDoubleClick={() => setEditing(f.id)}
                  onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); void putImage(f.id, e.dataTransfer.files[0]); }}>
                  {editing === f.id ? (
                    <input className="frame-title" autoFocus aria-label="版本名稱" defaultValue={f.title} onPointerDown={(e) => e.stopPropagation()}
                      onBlur={(e) => { const title = e.target.value.trim() || f.title; setBoard((b) => updateFrame(b, f.id, { title })); setEditing(null); }}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} />
                  ) : (
                    <h3 className="frame-title">{f.title}</h3>
                  )}
                  {f.image && <FrameImage id={f.image} />}
                  {empty && !f.image && <p className="frame-hint">把設計圖拖進來，或放便利貼；從四邊拉箭頭到下一版、拉虛線到提交。</p>}
                </section>
              );
            })}
            <svg className="edges" aria-hidden="true">
              <defs>
                <marker id="next-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9" fill="none" stroke="#8a8174" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></marker>
              </defs>
              {board.links.map((l) => {
                const a = rects.get(l.from), b = rects.get(l.to);
                if (!a || !b) return null;
                const { d } = linkPath(a, b);
                return (
                  <g key={l.id}>
                    <path className={`line ${l.to.startsWith('commit:') || l.from.startsWith('commit:') ? 'commit-ref' : l.kind}`} d={d} markerEnd={l.kind === 'next' ? 'url(#next-arrow)' : undefined} style={{ strokeWidth: selectedLink === l.id ? 2.6 : undefined }} />
                    <path className="hit" d={d} onPointerDown={(e) => { e.stopPropagation(); setSelectedLink(l.id); setSelected(null); }} />
                  </g>
                );
              })}
              {connect && rects.get(connect.from) && (
                <path className="line preview" d={linkPath(rects.get(connect.from)!, connect.over && rects.get(connect.over) ? rects.get(connect.over)! : { ...connect.to, w: 0, h: 0 }).d} />
              )}
            </svg>
            {board.links.map((l) => {
              const a = rects.get(l.from), b = rects.get(l.to);
              if (!a || !b) return null;
              const { mid } = linkPath(a, b);
              if (l.to.startsWith('commit:') || l.kind === 'next') return null;
              return (
                <button key={l.id} className={`edge-label ${l.kind} ${selectedLink === l.id ? 'selected' : ''}`} style={{ left: mid.x, top: mid.y }}
                  onPointerDown={(e) => { e.stopPropagation(); setSelectedLink(l.id); setSelected(null); }}>
                  {l.kind === 'blocks' ? '擋住' : '參考'}
                </button>
              );
            })}
            {cards.map((c) => {
              const r = rects.get(c.id)!;
              return (
                <article key={c.id} data-node-id={c.id} aria-label={`${c.author}：${STAGE_LABEL[c.stage]}`}
                  className={`card ${selected === c.id ? 'selected' : ''} ${connect?.over === c.id ? 'drop-target' : ''}`}
                  style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
                  onPointerDown={(e) => startDrag(e, c.id)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
                  onDoubleClick={() => onOpenItem(c.latest.id)}>
                  <div className="card-top">
                    <span className="avatar" aria-hidden="true">{[...c.author][0]?.toUpperCase()}</span>
                    <span className="card-name">{c.author}</span>
                    <span className={`tag tag-${c.stage}`}>{STAGE_LABEL[c.stage]}</span>
                  </div>
                  <span className="card-task" title={c.latest.subject}>{c.latest.subject}</span>
                  {c.latest.blocker && (c.latest.blocker.who || c.latest.blocker.needs) ? (
                    <span className="card-task" style={{ fontSize: 12, color: '#a33a2a' }} title={[c.latest.blocker.who && `在等：${c.latest.blocker.who}`, c.latest.blocker.needs && `還缺：${c.latest.blocker.needs}`].filter(Boolean).join('；')}>
                      {c.latest.blocker.needsHuman ? '需要人決定 · ' : ''}{c.latest.blocker.who ? `在等 ${c.latest.blocker.who}` : `還缺 ${c.latest.blocker.needs}`}
                    </span>
                  ) : (
                    <span className="card-task muted" style={{ fontSize: 12 }} title={c.latest.summary}>{c.latest.summary}</span>
                  )}
                  <div className="card-meta">
                    <span>{c.count} 筆回報</span>
                    {c.link && <a href={c.link} target="_blank" rel="noreferrer" onPointerDown={(e) => e.stopPropagation()}>{/\/pull\/(\d+)/.exec(c.link)?.[1] ? `PR #${/\/pull\/(\d+)/.exec(c.link)![1]}` : '連結'}</a>}
                  </div>
                </article>
              );
            })}
            {board.notes.map((n) => {
              const r = rects.get(n.id)!;
              return (
                <div key={n.id} data-node-id={n.id} data-color={n.color} className={`note ${selected === n.id ? 'selected' : ''} ${connect?.over === n.id ? 'drop-target' : ''}`}
                  style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
                  onPointerDown={(e) => startDrag(e, n.id)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
                  onDoubleClick={() => setEditing(n.id)}>
                  {editing === n.id ? (
                    <textarea autoFocus aria-label="便利貼內容" defaultValue={n.text} onPointerDown={(e) => e.stopPropagation()}
                      onBlur={(e) => { const text = e.target.value; setBoard((b) => updateNote(b, n.id, { text })); setEditing(null); }}
                      onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur(); }} />
                  ) : (
                    <div className="text" style={{ opacity: n.text ? 1 : 0.45 }}>{n.text || '雙擊輸入'}</div>
                  )}
                </div>
              );
            })}
            {selRect && !drag?.moved && !connect && handles(selRect).map(([side, p]) => (
              <button key={side} className="handle arrow" aria-label={`從${side}邊拉出箭頭`} style={{ left: p.x, top: p.y, transform: `scale(${1 / api.viewport.zoom})` }}
                onPointerDown={(e) => startConnect(e, selected!)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ARROWS[side]} /></svg>
              </button>
            ))}
          </>
        );
      }}
      overlay={(api) => (
        <>
          <div className="float tools" role="toolbar" aria-label="白板工具" style={{ top: 12, left: '50%', transform: 'translateX(-50%)' }} onPointerDown={(e) => e.stopPropagation()}>
            <button className="tool" aria-label="選取" aria-pressed={tool === 'select'} onClick={() => setTool('select')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M5 3l14 8-6 2-2 6z" /></svg>
            </button>
            <button className="tool" aria-label="新增便利貼" onClick={newNote}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v10l-6 6H4z" /><path d="M14 20v-6h6" /></svg>
            </button>
            <button className="tool" aria-label="新增設計版本框" onClick={newFrame}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18" /></svg>
            </button>
            <button className="tool" aria-label="拉連線：按住卡片或便利貼拖到另一張，或拖到提交白點" aria-pressed={tool === 'connect'} onClick={() => setTool((t) => (t === 'connect' ? 'select' : 'connect'))}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="6" r="2.5" /><path d="M8 16 16 8" /></svg>
            </button>
          </div>
          {git?.available && (
            <div className="float-card repo-card" onPointerDown={(e) => e.stopPropagation()}>
              <div className="repo-head"><span className="muted">工作樹</span><strong>{git.repo ?? '這個 repo'}</strong><span className="muted">{layout?.arms.filter((a) => a.named).length ?? 0} 條分支 · {layout?.commits.length ?? 0}{git.total && git.total > git.commits.length ? ` / ${git.total}` : ''} 筆提交</span>
                {onLoadMore && <button className="btn btn-ghost btn-sm" onClick={onLoadMore}>載入更早的提交</button>}</div>
              <div className="git-filter">
                <select aria-label="顯示哪些分支" value={view.branch ?? ''} onChange={(e) => { setView((v) => ({ ...v, branch: e.target.value || null })); setBranch(null); setCommit(null); }}>
                  <option value="">全部分支</option>
                  {allBranches.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
                <label><input type="checkbox" checked={view.remotes} onChange={(e) => { setView((v) => ({ ...v, remotes: e.target.checked })); setCommit(null); }} />顯示遠端分支</label>
              </div>
              {shownCommit && (
                <div className="repo-commit" aria-live="polite">
                  <span className="muted" style={{ fontSize: 11 }}>{shownCommit.branch && !shownCommit.branch.startsWith('~') ? shownCommit.branch : '合併進來的提交'}{shownCommit.refs.length ? ' · 掌尖（最新提交）' : ''}{shownCommit.parents.length > 1 ? ' · 合併提交' : ''}</span>
                  <strong>{shownCommit.url ? <a href={shownCommit.url} target="_blank" rel="noreferrer">{shownCommit.subject}</a> : shownCommit.subject}</strong>
                  <span className="mono">{shownCommit.hash.slice(0, 7)} · {shownCommit.author} · {new Date(shownCommit.date).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })}</span>
                </div>
              )}
            </div>
          )}
          {!layout && git && !git.available && <div className="float-card repo-card"><span className="muted">{git.message ?? '這次建置沒有附上 Git 歷史。'}</span></div>}
          <DecisionsCard asks={asks} drafts={drafts} onOpen={onOpenItem} />
          <div className="local-note">連線、便利貼和版本框目前只存在這個瀏覽器</div>
          {pending && (() => {
            const p = api.toLocal(pending.at);
            return (
              <div className="float" role="dialog" aria-label="選擇連線種類" style={{ left: p.x + 8, top: p.y + 8 }} onPointerDown={(e) => e.stopPropagation()}>
                <span className="label">放開來連結：</span>
                {pending.from.startsWith('frame-') && pending.to.startsWith('frame-') && <button className="btn btn-ghost" autoFocus onClick={() => finishLink('next')}>下一版</button>}
                <button className="btn btn-ghost pick-blocks" autoFocus={!(pending.from.startsWith('frame-') && pending.to.startsWith('frame-'))} onClick={() => finishLink('blocks')}>擋住</button>
                <button className="btn btn-ghost" onClick={() => finishLink('refs')}>參考</button>
                <button className="btn btn-ghost" onClick={() => setPending(null)}>取消</button>
              </div>
            );
          })()}
          {linkObj && (() => {
            const a = rects.get(linkObj.from), b = rects.get(linkObj.to);
            if (!a || !b) return null;
            const p = api.toLocal(linkPath(a, b).mid);
            return (
              <div className="float" style={{ left: p.x, top: p.y + 18, transform: 'translateX(-50%)' }} onPointerDown={(e) => e.stopPropagation()}>
                {linkObj.kind !== 'next' && (
                  <button className="btn btn-ghost" onClick={() => setBoard((s) => ({ ...s, links: s.links.map((l) => (l.id === linkObj.id ? { ...l, kind: l.kind === 'blocks' ? 'refs' : 'blocks' } : l)) }))}>
                    改成{linkObj.kind === 'blocks' ? '參考' : '擋住'}
                  </button>
                )}
                <button className="btn btn-ghost" onClick={() => { setBoard((s) => removeLink(s, linkObj.id)); setSelectedLink(null); }}>刪除連線</button>
              </div>
            );
          })()}
          {selected?.startsWith('note-') && !editing && selRect && (() => {
            const p = api.toLocal({ x: selRect.x + selRect.w / 2, y: selRect.y });
            return (
              <div className="float" style={{ left: p.x, top: p.y - 44, transform: 'translateX(-50%)' }} onPointerDown={(e) => e.stopPropagation()}>
                {(['yellow', 'green', 'blue', 'pink', 'violet'] as NoteColor[]).map((color) => (
                  <button key={color} className="icon-btn" aria-label={`顏色 ${color}`} onClick={() => setBoard((b) => updateNote(b, selected, { color }))}>
                    <span className="note" data-color={color} style={{ position: 'static', width: 14, height: 14, padding: 0, borderRadius: '50%', display: 'block' }} />
                  </button>
                ))}
                <button className="btn btn-ghost" onClick={() => setEditing(selected)}>編輯</button>
                <button className="btn btn-ghost" onClick={() => { setBoard((b) => removeNote(b, selected)); setSelected(null); }}>刪除</button>
              </div>
            );
          })()}
          {selected?.startsWith('frame-') && editing !== selected && selRect && (() => {
            const p = api.toLocal({ x: selRect.x + selRect.w / 2, y: selRect.y });
            return (
              <div className="float" style={{ left: p.x, top: p.y - 78, transform: 'translateX(-50%)' }} onPointerDown={(e) => e.stopPropagation()}>
                <button className="btn btn-ghost" onClick={() => setEditing(selected)}>重新命名</button>
                <label className="btn btn-ghost" style={{ cursor: 'pointer' }}>
                  {board.frames.find((f) => f.id === selected)?.image ? '換圖片' : '放圖片'}
                  <input type="file" accept="image/*" hidden onChange={(e) => { void putImage(selected, e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {board.frames.find((f) => f.id === selected)?.image && <button className="btn btn-ghost" onClick={() => clearImage(selected)}>移除圖片</button>}
                <button className="btn btn-ghost" onClick={() => { const img = board.frames.find((f) => f.id === selected)?.image; setBoard((b) => removeFrame(b, selected)); if (img) void deleteImage(img); setSelected(null); }}>刪除版本框</button>
              </div>
            );
          })()}
          {toast && <div className="float" role="status" style={{ left: '50%', top: 48, transform: 'translateX(-50%)', padding: '4px 12px' }}>{toast}</div>}
          {cards.length === 0 && board.notes.length === 0 && board.frames.length === 0 && (
            <div className="canvas-empty"><strong>還沒有工作回報</strong>agent 送出第一筆交接或任務後，卡片會出現在這裡。</div>
          )}
        </>
      )}
    />
  );
}
