import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { GitBranch } from 'lucide-react';
import type { WorkItem } from '../types.ts';
import { layoutGit, type LaidCommit } from '../git/lanes.ts';
import { gitGeometry, LANE_W, TABLE_W } from '../git/geometry.ts';
import { badgesByCommit, viewSnapshot, type GitView } from '../git/contract.ts';
import { GitTree } from '../git/GitTree.tsx';
import { DecisionsCard } from '../DecisionsPanel.tsx';
import { InfiniteCanvas, type CanvasApi } from './InfiniteCanvas.tsx';
import { BoardDiscussion, BoardOutline } from './BoardDetails.tsx';
import { itemFields, newOpId, type HubItem, type Relation, type Side } from './hub.ts';
import {
  anchor, arrowItem, arrowPath, DESIGN_SIZE, handlePoint, isCard, linkChoices, nearestSide, NOTE_SIZE, noteColor, RELATION_LABEL, rectOf, SIDES,
  sidePath, snapTarget, type SnapTarget,
} from './items.ts';
import type { HubBoard } from './useHubBoard.ts';
import type { Point, Rect, Viewport } from './viewport.ts';

const FIT_INSET = { top: 88, right: 40, bottom: 76, left: 40 };
const FIT_INSET_ASKS = { ...FIT_INSET, right: 290 };
const SNAP_PX = 28;
const MAX_PREVIEW_BYTES = 380 * 1024; // base64 of this stays under the Hub's 512 KiB per preview
const MAX_GIT_SNAPSHOT_BYTES = 10 * 1024 * 1024;
const viewKey = (base: string) => `pawprint:view:v1:${base}`;
const ARROW_ICON: Record<Side, string> = { top: 'M12 19V5m-6 6 6-6 6 6', right: 'M5 12h14m-6-6 6 6-6 6', bottom: 'M12 5v14m-6-6 6 6 6-6', left: 'M19 12H5m6-6-6 6 6 6' };
const SIDE_LABEL: Record<Side, string> = { top: '上', right: '右', bottom: '下', left: '左' };

const ENGLISH_RELATION: Record<Relation, string> = { blocks: 'Blocks', reference: 'Reference', version: 'Next version' };

type Drag = { id: string; pointer: number; start: Point; origin: Point; moved: boolean };
type Connect = { fromId: string; side: Side; to: Point; snap: SnapTarget | null };
type Pending = { fromId: string; side: Side; target: SnapTarget; at: Point; choices: Relation[] };

function linkedCard(items: HubItem[]) {
  const id = new URLSearchParams(location.hash.slice(1)).get('item');
  return items.find(item => item.id === id && isCard(item));
}

function readView(raw: string | null): Viewport | null {
  try {
    const v = JSON.parse(raw ?? 'null');
    return v && [v.x, v.y, v.zoom].every(Number.isFinite) && v.zoom > 0 ? { x: v.x, y: v.y, zoom: v.zoom } : null;
  } catch { return null; }
}

export function BoardView({ board, asks, bg, onOpenItem, allowGitImport = false }: {
  board: HubBoard;
  asks: WorkItem[] | null;
  bg: 'white' | 'paper';
  onOpenItem?: (id: string) => void;
  allowGitImport?: boolean;
}) {
  const trial = board.mock === 'local-trial';
  const relationLabel = trial ? ENGLISH_RELATION : RELATION_LABEL;
  const snapshot = board.snapshot!;
  const git = board.git;
  const [tool, setTool] = useState<'select' | 'connect'>('select');
  const [openingCard] = useState(() => linkedCard(snapshot.items));
  const [selected, setSelected] = useState<string | null>(openingCard?.id ?? null);
  // Keep the version the editor opened with. SSE can replace the item before blur.
  const [editing, setEditing] = useState<HubItem | null>(null);
  const [showGit, setShowGit] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [moved, setMoved] = useState<Record<string, Point>>({}); // positions sent but not yet confirmed
  const [connect, setConnect] = useState<Connect | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [gitView, setGitView] = useState<GitView>({ branch: null, remotes: true });
  const [branch, setBranch] = useState<string | null>(null);
  const [commit, setCommit] = useState<LaidCommit | null>(null);
  const [outline, setOutline] = useState(false);
  const [discussionId, setDiscussionId] = useState<string | null>(null);
  const [importingGit, setImportingGit] = useState(false);
  const apiRef = useRef<CanvasApi | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const designParent = useRef<string | null>(null);
  const gitFileRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialView = useMemo(() => {
    try { return readView(localStorage.getItem(viewKey(board.base))); }
    catch { return null; }
  }, [board.base]);

  const items = snapshot.items;
  useEffect(() => {
    const follow = () => {
      const item = linkedCard(items);
      if (!item) return;
      setSelected(item.id);
      apiRef.current?.focus({ x: item.x + item.w / 2, y: item.y + item.h / 2 });
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [items]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const cards = useMemo(() => {
    const all = items.filter(isCard);
    // A remote deletion must not unmount a live textarea and lose its contents.
    if (editing && !byId.has(editing.id)) all.push(editing);
    return all;
  }, [items, byId, editing]);
  useEffect(() => {
    if (!editing && !board.pendingWrites) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [editing, board.pendingWrites]);
  const rectFor = (id: string): Rect | undefined => {
    const item = byId.get(id) ?? (editing?.id === id ? editing : undefined);
    if (!item) return undefined;
    if (drag?.moved && drag.id === id) return { ...rectOf(item), ...drag.origin };
    return moved[id] ? { ...rectOf(item), ...moved[id] } : rectOf(item);
  };

  // The Git tree sits where the Hub says (graphOrigin), or left of the cards when it says nothing.
  const visibleGit = useMemo(() => git?.available ? viewSnapshot(git, gitView) : null, [git, gitView]);
  const layout = useMemo(() => (visibleGit?.commits.length ? layoutGit(visibleGit.commits, visibleGit.branches, visibleGit.defaultBranch) : null), [visibleGit]);
  const commitBadges = useMemo(() => badgesByCommit(visibleGit?.refs ?? []), [visibleGit]);
  const branchNames = useMemo(() => {
    if (!git) return [];
    if (gitView.remotes) return git.branches.map((ref) => ref.name).sort();
    return (git.refs ?? []).filter((ref) => ref.kind === 'local').map((ref) => ref.name).sort();
  }, [git, gitView.remotes]);
  const geo = useMemo(() => {
    if (!layout) return null;
    const o = snapshot.graphOrigin ?? (cards.length ? { x: Math.min(...cards.map((c) => c.x)) - (layout.lanes * LANE_W + TABLE_W + 140), y: Math.min(...cards.map((c) => c.y)) } : { x: 0, y: 0 });
    return gitGeometry(layout, { x: o.x + 40, y: o.y + 10 });
  }, [layout, snapshot.graphOrigin, cards]);
  const dot = (sha: string) => geo?.commit.get(sha);
  const shownBranch = branch ?? layout?.arms.filter((arm) => arm.named).at(-1)?.branch ?? null;
  const shownCommit = layout?.commits.find((item) => commit ? item.hash === commit.hash : shownBranch && item.refs.includes(shownBranch)) ?? null;

  function updateGitView(view: GitView) {
    setGitView(view);
    setBranch(null);
    setCommit(null);
  }

  const canvasRects = useMemo(() => [
    ...cards.map((c) => ({ ...rectOf(c), kind: c.type })),
    ...(geo ? [{ ...geo.bounds, kind: 'git' }] : []),
  ], [cards, geo]);

  // Dragging an arrow: follow the pointer, snap to what the Hub would accept, release or Esc ends it.
  useEffect(() => {
    if (!connect) return;
    const source = byId.get(connect.fromId);
    if (!source) { setConnect(null); return; }
    const targets = cards.filter((c) => linkChoices(source, c).length > 0).map((c) => ({ id: c.id, rect: rectFor(c.id)! }));
    const dots = (source.type === 'note' || source.type === 'design') && geo ? [...geo.commit].map(([sha, point]) => ({ sha, point })) : [];
    const find = (e: PointerEvent) => {
      const api = apiRef.current!;
      const to = api.toWorld(e.clientX, e.clientY);
      return { to, snap: snapTarget(to, targets, dots, SNAP_PX / api.viewport.zoom, source.id) };
    };
    const move = (e: PointerEvent) => { const { to, snap } = find(e); setConnect((c) => (c ? { ...c, to, snap } : c)); };
    const up = (e: PointerEvent) => {
      const { to, snap } = find(e);
      setConnect(null);
      if (!snap) { board.setNotice(trial ? 'Connection canceled. Drop on another note to connect it.' : '沒有接到卡片或提交，連線已取消。'); return; }
      const choices = linkChoices(source, snap.kind === 'card' ? byId.get(snap.id)! : { sha: snap.sha });
      if (choices.length === 1) { void saveLink(source, connect.side, snap, choices[0]); return; }
      setPending({ fromId: source.id, side: connect.side, target: snap, at: to, choices: [...choices].sort((a) => (a === 'version' ? -1 : 0)) });
    };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { setConnect(null); board.setNotice(trial ? 'Connection canceled.' : '已取消連線。'); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('keydown', esc); };
  }, [connect?.fromId, connect?.side, items, geo]); // eslint-disable-line react-hooks/exhaustive-deps

  function saveLink(source: HubItem, side: Side, target: SnapTarget, relation: Relation) {
    setPending(null);
    const arrow = arrowItem(newOpId(), source, side, target, relation);
    return board.send('upsert', { item: itemFields(arrow), expectedVersion: 0 }, `${relationLabel[relation]}連線`);
  }

  function startDrag(e: ReactPointerEvent<HTMLElement>, item: HubItem) {
    if (e.button !== 0 || editing?.id === item.id) return;
    e.stopPropagation();
    setSelected(item.id);
    setPending(null);
    if (tool === 'connect') {
      e.preventDefault();
      const api = apiRef.current!;
      const p = api.toWorld(e.clientX, e.clientY);
      setConnect({ fromId: item.id, side: nearestSide(rectFor(item.id)!, p), to: p, snap: null });
      return;
    }
    const r = rectFor(item.id)!;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: item.id, pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin: { x: r.x, y: r.y }, moved: false });
  }
  function moveDrag(e: ReactPointerEvent<HTMLElement>) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const zoom = apiRef.current?.viewport.zoom ?? 1;
    const dx = (e.clientX - drag.start.x) / zoom, dy = (e.clientY - drag.start.y) / zoom;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    setDrag({ ...drag, start: { x: e.clientX, y: e.clientY }, origin: { x: drag.origin.x + dx, y: drag.origin.y + dy }, moved: true });
  }
  async function endDrag(e: ReactPointerEvent<HTMLElement>) {
    if (!drag || drag.pointer !== e.pointerId) return;
    setDrag(null);
    const item = byId.get(drag.id);
    if (!drag.moved || !item) return;
    const to = { x: Math.round(drag.origin.x), y: Math.round(drag.origin.y) };
    setMoved((m) => ({ ...m, [item.id]: to }));
    await board.send('upsert', { item: itemFields({ ...item, ...to }), expectedVersion: item.version }, `移動${item.type === 'design' ? '設計卡' : '便貼'}`);
    setMoved(({ [item.id]: _, ...rest }) => rest);
  }
  function startConnect(e: ReactPointerEvent<HTMLElement>, fromId: string, side: Side) {
    e.stopPropagation();
    e.preventDefault();
    setPending(null);
    setConnect({ fromId, side, to: apiRef.current!.toWorld(e.clientX, e.clientY), snap: null });
  }
  async function newNote(at?: Point, recovered?: string) {
    const c = at ?? apiRef.current?.center() ?? { x: 0, y: 0 };
    const note: HubItem = { id: newOpId(), type: 'note', x: Math.round(c.x - NOTE_SIZE.w / 2), y: Math.round(c.y - NOTE_SIZE.h / 2), ...NOTE_SIZE, text: recovered ?? '', tags: [], version: 1 };
    if (!at) {
      // Repeated toolbar clicks should not put every note on the same spot.
      for (let step = 0; step < 3 && cards.some(card => Math.abs(card.x - note.x) < 20 && Math.abs(card.y - note.y) < 20); step++) {
        note.x += 28;
        note.y += 28;
      }
    }
    if (!await board.send('upsert', { item: itemFields(note), expectedVersion: 0 }, '新便貼')) return false;
    setTool('select');
    setSelected(note.id);
    if (recovered === undefined) setEditing(note);
    return true;
  }
  function saveText(item: HubItem, text: string) {
    setEditing(null);
    if (text === item.text) return;
    void board.send('upsert', { item: itemFields({ ...item, text }), expectedVersion: item.version }, item.type === 'design' ? '設計卡名稱' : '便貼內容');
  }
  function remove(item: HubItem) {
    setSelected(null);
    void board.send('delete', { id: item.id, expectedVersion: item.version }, `刪除${item.type === 'arrow' ? '連線' : item.type === 'design' ? '設計卡' : '便貼'}`);
  }
  function mayRemove(item: HubItem) {
    return item.type !== 'note' || !item.ownerId || item.ownerId === snapshot.viewerId;
  }
  function chooseDesign(previousId: string | null = null) {
    designParent.current = previousId;
    fileRef.current?.click();
  }
  async function addDesign(file: File, previousId: string | null) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { board.setNotice('預覽圖要是 PNG、JPEG 或 WebP。'); return; }
    if (file.size > MAX_PREVIEW_BYTES) { board.setNotice('預覽圖要小於 380 KB。'); return; }
    let image: string;
    try {
      image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    } catch {
      board.setNotice('無法讀取這張預覽圖。');
      return;
    }
    const id = newOpId();
    const center = apiRef.current?.center() ?? { x: 0, y: 0 };
    const item: HubItem = {
      id, type: 'design', x: Math.round(center.x - DESIGN_SIZE.w / 2), y: Math.round(center.y - DESIGN_SIZE.h / 2),
      ...DESIGN_SIZE, text: file.name.replace(/\.[^.]+$/, '').slice(0, 60), tags: [], version: 0,
      design: { image, date: new Date().toISOString().slice(0, 10), reason: '', series: id, version: 1 },
    };
    const fields = { item: itemFields(item), ...(previousId ? { previousId } : {}) };
    if (await board.send('design-add', fields, '新設計版本')) setSelected(id);
  }
  async function importGit(file: File) {
    if (!allowGitImport || importingGit) return;
    if (file.size > MAX_GIT_SNAPSHOT_BYTES) {
      board.setNotice('Git 快照超過 10 MiB。');
      return;
    }
    setImportingGit(true);
    try { await board.importGit(file); }
    finally { setImportingGit(false); }
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') { setOutline(false); setDiscussionId(null); }
    if (editing || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'Escape') { setPending(null); setSelected(null); setTool('select'); }
    const item = selected ? byId.get(selected) : undefined;
    if ((e.key === 'Delete' || e.key === 'Backspace') && item && (item.type === 'arrow' || item.type === 'note') && mayRemove(item)) {
      e.preventDefault();
      remove(item);
    }
  }
  function saveView(v: Viewport) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      try { localStorage.setItem(viewKey(board.base), JSON.stringify(v)); }
      catch { /* The camera is optional, and board data stays on the server. */ }
    }, 250);
  }

  const selectedItem = selected ? byId.get(selected) : undefined;
  const discussedItem = discussionId ? byId.get(discussionId) : undefined;
  const selRect = selectedItem && isCard(selectedItem) ? rectFor(selectedItem.id) : undefined;
  const preview = (() => {
    const r = connect && rectFor(connect.fromId);
    if (!connect || !r) return null;
    const toSide = connect.snap?.kind === 'card' ? connect.snap.side : null;
    return sidePath(anchor(r, connect.side), connect.side, connect.snap?.point ?? connect.to, toSide);
  })();
  const dropId = connect?.snap?.kind === 'card' ? connect.snap.id : pending?.target.kind === 'card' ? pending.target.id : null;
  const dropDot = connect?.snap?.kind === 'commit' ? `commit:${connect.snap.sha}` : pending?.target.kind === 'commit' ? `commit:${pending.target.sha}` : null;
  const arrows = items.filter((i) => i.type === 'arrow');
  const pins = items.filter((i) => i.type === 'note' && i.pinSha);

  return (
    <InfiniteCanvas
      label={trial ? 'Pawprint board' : 'Pawprint 白板'}
      english={trial}
      fitInset={asks ? FIT_INSET_ASKS : FIT_INSET}
      bg={bg}
      rects={git ? canvasRects : []}
      startRect={openingCard ? rectOf(openingCard) : geo?.bounds}
      initialViewport={openingCard ? null : initialView}
      onViewportChange={saveView}
      className={connect || tool === 'connect' ? 'connecting' : ''}
      onBackgroundDown={() => { setSelected(null); setPending(null); }}
      onBackgroundDoubleClick={at => { if (tool === 'select') void newNote(at); }}
      onKeyDown={onKey}
      world={(api) => {
        apiRef.current = api;
        return (
          <>
            {layout && geo && (
              <GitTree layout={layout} geo={geo} badges={commitBadges} head={visibleGit?.head} selectedBranch={shownBranch} selectedCommit={shownCommit?.hash ?? null} dropTarget={dropDot}
                onPickBranch={(b) => { setBranch(b); setCommit(null); }} onPickCommit={(c) => { setCommit(c); if (c.branch) setBranch(c.branch); }} />
            )}
            <svg className="edges" aria-hidden="true">
              <defs>
                <marker id="pp-head" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                  <path d="M1 1 9 5 1 9" fill="none" stroke="context-stroke" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </marker>
              </defs>
              {pins.map((n) => {
                const p = arrowPath({ ...n, type: 'arrow', fromId: n.id, toSha: n.pinSha }, rectFor, dot);
                return p ? <path key={`pin-${n.id}`} className="line commit-ref" d={p.d} /> : null;
              })}
              {arrows.map((a) => {
                const p = arrowPath(a, rectFor, dot);
                if (!p) return null;
                const toCommit = Boolean(a.fromSha || a.toSha);
                return (
                  <g key={a.id} data-arrow-id={a.id} data-relation={a.relation ?? ''}>
                    <path className={`line ${toCommit ? 'commit-ref' : a.relation ?? (a.dashed ? 'reference' : 'blocks')}`} d={p.d}
                      markerEnd={toCommit ? undefined : 'url(#pp-head)'} style={{ strokeWidth: selected === a.id ? 2.8 : undefined }} />
                    <path className="hit" d={p.d} onPointerDown={(e) => { e.stopPropagation(); setSelected(a.id); setPending(null); }} />
                  </g>
                );
              })}
              {preview && <path className="line preview" d={preview.d} markerEnd={connect?.snap?.kind === 'card' ? 'url(#pp-head)' : undefined} />}
            </svg>
            {arrows.filter((a) => a.relation === 'blocks').map((a) => {
              const p = arrowPath(a, rectFor, dot);
              return p ? <span key={`l-${a.id}`} className="edge-label blocks" style={{ left: p.mid.x, top: p.mid.y }}>{relationLabel.blocks}</span> : null;
            })}
            {cards.map((item) => {
              const r = rectFor(item.id)!;
              const cls = `${selected === item.id ? 'selected' : ''} ${dropId === item.id ? 'drop-target' : ''}`;
              const handlers = { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => startDrag(e, item), onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag };
              if (item.type === 'section') {
                return <div key={item.id} data-node-id={item.id} data-type="section" className={`section-frame ${cls}`}
                  style={{ left: r.x, top: r.y, width: r.w, height: r.h }}><span {...handlers}>{item.text}</span></div>;
              }
              if (item.type === 'design') {
                return (
                  <article key={item.id} data-node-id={item.id} data-type="design" className={`design-card ${cls}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} {...handlers}
                    aria-label={`設計 V${item.design?.version ?? '?'}：${item.text}`} onDoubleClick={() => { if (editing?.id !== item.id) setEditing(item); }}>
                    <header>
                      <strong>V{item.design?.version ?? '?'}</strong><span aria-hidden="true">·</span>
                      {editing?.id === item.id
                        ? <input autoFocus aria-label="設計卡名稱" defaultValue={editing.text} maxLength={120} onPointerDown={(e) => e.stopPropagation()}
                            onBlur={(e) => saveText(editing, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} />
                        : <span className="title">{item.text || '未命名'}</span>}
                    </header>
                    {item.design?.image && <img src={item.design.image} alt="" draggable={false} />}
                  </article>
                );
              }
              if (item.type === 'note') {
                return (
                  <div key={item.id} data-node-id={item.id} data-type="note" data-color={noteColor(item.id)} className={`note ${cls}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} {...handlers}
                    onDoubleClick={() => { if (editing?.id !== item.id) setEditing(item); }}>
                    {editing?.id === item.id ? (
                      <textarea autoFocus aria-label={trial ? 'Sticky note text' : '便貼內容'} defaultValue={editing.text} onPointerDown={(e) => e.stopPropagation()}
                        onBlur={(e) => saveText(editing, e.target.value)} onKeyDown={(e) => {
                          if (!e.nativeEvent.isComposing && (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && ['Enter', 's'].includes(e.key)))) {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }} />
                    ) : (
                      <div className="text" style={{ opacity: item.text ? 1 : 0.45 }}>{item.text || (trial ? 'Double-click to edit' : '雙擊輸入')}</div>
                    )}
                  </div>
                );
              }
              return (
                <article key={item.id} data-node-id={item.id} data-type={item.type} className={`card ${cls}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} {...handlers}>
                  <span className="card-task">{item.text || (item.sha ? `提交 ${item.sha.slice(0, 7)}` : '卡片')}</span>
                </article>
              );
            })}
            {connect?.snap?.kind === 'card' && <span className="snap-dot" style={{ left: connect.snap.point.x, top: connect.snap.point.y }} />}
            {selRect && !drag?.moved && !connect && !editing && SIDES.map((side) => {
              const p = handlePoint(selRect, side, 22);
              return (
                <button key={side} className="handle arrow" data-side={side} aria-label={trial ? `Draw a connection from the ${side} edge` : `從${SIDE_LABEL[side]}邊拉出箭頭`} style={{ left: p.x, top: p.y, transform: `scale(${1 / api.viewport.zoom})` }}
                  onPointerDown={(e) => startConnect(e, selectedItem!.id, side)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ARROW_ICON[side]} /></svg>
                </button>
              );
            })}
          </>
        );
      }}
      overlay={(api) => (
        <>
          {outline && (
            <BoardOutline english={trial} items={cards} commits={layout?.commits ?? []} close={() => setOutline(false)}
              onPick={(item) => {
                api.focus({ x: item.x + item.w / 2, y: item.y + item.h / 2 });
                setSelected(item.id);
                setOutline(false);
              }}
              onPickCommit={(choice) => {
                const point = dot(choice.hash);
                if (point) api.focus(point);
                setCommit(choice);
                if (choice.branch) setBranch(choice.branch);
                setSelected(null);
                setOutline(false);
              }} />
          )}
          {discussedItem && <BoardDiscussion key={discussedItem.id} item={discussedItem} board={board} close={() => setDiscussionId(null)} />}
          <div className="float tools" role="toolbar" aria-label={trial ? 'Board tools' : '白板工具'} style={{ top: 12, left: '50%', transform: 'translateX(-50%)' }} onPointerDown={(e) => e.stopPropagation()}>
            <button className="tool" aria-label={trial ? 'Select' : '選取'} aria-pressed={tool === 'select'} onClick={() => setTool('select')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M5 3l14 8-6 2-2 6z" /></svg>
            </button>
            <button className="tool add-note" aria-label={trial ? 'Add sticky note' : '新增便貼'} title={trial ? 'Add sticky note' : '新增便利貼'} onClick={() => void newNote()}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v10l-6 6H4z" /><path d="M14 20v-6h6" /></svg>
              <span>{trial ? 'Add sticky note' : '新增便利貼'}</span>
            </button>
            {!trial && <button className="tool tool-label" aria-label="新增設計" title="新增設計圖" onClick={() => chooseDesign()}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v16H4zM4 16l4-4 4 4 3-3 5 4" /><circle cx="15.5" cy="8.5" r="1" /></svg>
              <span>設計圖</span>
            </button>}
            <button className="tool tool-label" title={trial ? 'Connect notes' : '拉連線'} aria-label={trial ? 'Connect notes' : '拉連線：按住卡片拖到另一張卡片或提交白點'} aria-pressed={tool === 'connect'} onClick={() => setTool((t) => (t === 'connect' ? 'select' : 'connect'))}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="6" r="2.5" /><path d="M8 16 16 8" /></svg>
              <span>{trial ? 'Connect' : '連線'}</span>
            </button>
            {!trial && <button className="tool" aria-label="工作樹" title="工作樹" aria-expanded={showGit} onClick={() => setShowGit(!showGit)}>
              <GitBranch size={18} />
            </button>}
            <button className="tool" aria-label={trial ? 'Search board' : '搜尋白板'} title={trial ? 'Search board' : '搜尋白板'} aria-expanded={outline} onClick={() => { setOutline(!outline); setDiscussionId(null); }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="10" cy="10" r="5" /><path d="m14 14 5 5" /></svg>
            </button>
            {!trial && selectedItem && isCard(selectedItem) && (
              <button className="tool" aria-label="討論" title="討論" aria-expanded={discussionId === selectedItem.id} onClick={() => {
                setOutline(false);
                setDiscussionId(discussionId === selectedItem.id ? null : selectedItem.id);
              }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v12h-9l-5 4v-4H4z" /></svg>
              </button>
            )}
          </div>
          {git && showGit && (
            <div className="float-card repo-card" onPointerDown={(e) => e.stopPropagation()}>
              {git.available ? (
                <div className="repo-head">
                  <span className="muted">工作樹</span><strong>{git.repo ?? '這個 repo'}</strong>
                  <span className="muted">{layout?.arms.filter((arm) => arm.named).length ?? 0} 條分支 · {layout?.commits.length ?? 0}{git.total && git.total > git.commits.length ? ` / ${git.total}` : ''} 筆提交</span>
                  {git.nextOffset != null && <button className="btn btn-ghost btn-sm" onClick={() => void board.loadMore()}>載入更早的提交</button>}
                </div>
              ) : <span className="muted">{git.message ?? '這個白板還沒有提交紀錄。'}</span>}
              {git.available && git.commits.length > 0 && (
                <div className="git-filter">
                  <select aria-label="顯示哪些分支" value={gitView.branch ?? ''} onChange={(e) => updateGitView({ ...gitView, branch: e.target.value || null })}>
                    <option value="">全部分支</option>
                    {branchNames.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                  <label><input type="checkbox" checked={gitView.remotes} onChange={(e) => updateGitView({ branch: null, remotes: e.target.checked })} />顯示遠端分支</label>
                </div>
              )}
              {allowGitImport && (
                <div className="repo-head">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={importingGit} onClick={() => gitFileRef.current?.click()}>{importingGit ? '匯入中…' : '匯入 Git 快照'}</button>
                  <input ref={gitFileRef} type="file" hidden accept="application/json,.json" aria-label="Git 快照 JSON" onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (file) void importGit(file);
                  }} />
                </div>
              )}
              {shownCommit && (
                <div className="repo-commit" aria-live="polite">
                  <span className="muted" style={{ fontSize: 11 }}>{shownCommit.branch?.startsWith('~') ? '合併進來的提交' : shownCommit.branch ?? '提交'}{shownCommit.refs.length ? ' · 掌尖（最新提交）' : ''}{shownCommit.parents.length > 1 ? ' · 合併提交' : ''}</span>
                  <strong>{shownCommit.url ? <a href={shownCommit.url} target="_blank" rel="noreferrer">{shownCommit.subject}</a> : shownCommit.subject}</strong>
                  <span className="mono">{shownCommit.hash.slice(0, 7)} · {shownCommit.author} · {new Date(shownCommit.date).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })}</span>
                </div>
              )}
            </div>
          )}
          {asks && onOpenItem && <DecisionsCard asks={asks} onOpen={onOpenItem} />}
          <div className="sync-pill" role="status" data-live={board.live} title={trial ? undefined : `版本 ${snapshot.revision}`}>
            {trial ? (editing ? 'Click outside the note to finish editing' : 'Trial edits stay in this tab') : board.mock ? '展示模式 · 本機替代服務，不是正式 Hub' : board.live === 'retrying' ? '即時連線中斷，正在重連'
              : board.pendingWrites ? '儲存中…' : editing ? '點空白處儲存' : board.live === 'open' ? '即時同步中' : '連線中…'}
          </div>
          {board.conflict ? (
            <div className="float-card board-details conflict" role="alert" onPointerDown={e => e.stopPropagation()}>
              <strong>這張便利貼已被修改或刪除</strong>
              <p>白板保留了對方的更新。你的版本留在這個瀏覽器，可以複製文字或另存一張。</p>
              <textarea aria-label="我的衝突草稿" readOnly value={board.conflict.conflictText} rows={4} />
              <button className="btn btn-primary" disabled={!!board.pendingWrites} onClick={async () => {
                const draft = board.conflict!;
                if (await newNote(undefined, draft.conflictText)) board.dismissConflict(draft.opId);
              }}>另存新便利貼</button>
              <button className="btn btn-ghost" onClick={() => board.dismissConflict(board.conflict!.opId)}>捨棄這份草稿</button>
            </div>
          ) : board.drafts.length > 0 && (
            <div className="float drafts" role="alert" onPointerDown={(e) => e.stopPropagation()}>
              <span className="label">草稿：{board.drafts.length} 筆操作只存在這個瀏覽器，還沒送到 Hub</span>
              <button className="btn btn-ghost" onClick={() => void board.resendDrafts()}>重送</button>
              <button className="btn btn-ghost" onClick={board.discardDrafts}>捨棄</button>
            </div>
          )}
          {pending && (() => {
            const p = api.toLocal(pending.at);
            const source = byId.get(pending.fromId);
            return (
              <div className="float" role="dialog" aria-label={trial ? 'Choose connection type' : '選擇連線種類'} style={{ left: p.x + 8, top: p.y + 8 }} onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => { if (e.key === 'Escape') { setPending(null); board.setNotice(trial ? 'Connection canceled.' : '已取消連線。'); } }}>
                <span className="label">{trial ? 'Connection type' : '連線類型'}</span>
                {pending.choices.map((r, i) => (
                  <button key={r} className={`btn btn-ghost ${r === 'blocks' ? 'pick-blocks' : ''}`} autoFocus={i === 0} onClick={() => source && void saveLink(source, pending.side, pending.target, r)}>{relationLabel[r]}</button>
                ))}
                <button className="btn btn-ghost" onClick={() => setPending(null)}>{trial ? 'Cancel' : '取消'}</button>
              </div>
            );
          })()}
          {selectedItem?.type === 'arrow' && (() => {
            const p = arrowPath(selectedItem, rectFor, dot);
            if (!p) return null;
            const at = api.toLocal(p.mid);
            const from = selectedItem.fromId ? byId.get(selectedItem.fromId) : undefined;
            const to = selectedItem.toId ? byId.get(selectedItem.toId) : selectedItem.toSha ? { sha: selectedItem.toSha } : undefined;
            const choices = from && to ? linkChoices(from, to) : [];
            return (
              <div className="float" style={{ left: at.x, top: at.y + 18, transform: 'translateX(-50%)' }} onPointerDown={(e) => e.stopPropagation()}>
                {choices.filter((r) => r !== selectedItem.relation).map((r) => (
                  <button key={r} className="btn btn-ghost" onClick={() => void board.send('upsert', { item: itemFields({ ...selectedItem, relation: r, dashed: r === 'reference' }), expectedVersion: selectedItem.version }, '改連線類型')}>{trial ? `Change to ${relationLabel[r].toLowerCase()}` : `改成${relationLabel[r]}`}</button>
                ))}
                <button className="btn btn-ghost" onClick={() => remove(selectedItem)}>{trial ? 'Delete connection' : '刪除連線'}</button>
              </div>
            );
          })()}
          {selectedItem && selRect && !editing && !drag?.moved && !connect && (selectedItem.type === 'note' || selectedItem.type === 'design') && (() => {
            const p = api.toLocal({ x: selRect.x + selRect.w / 2, y: selRect.y });
            return (
              <div className="float" style={{ left: p.x, top: p.y - 74, transform: 'translateX(-50%)' }} onPointerDown={(e) => e.stopPropagation()}>
                <button className="btn btn-ghost" onClick={() => setEditing(selectedItem)}>{selectedItem.type === 'note' ? (trial ? 'Edit' : '編輯') : '改名稱'}</button>
                {selectedItem.type === 'design' && <button className="btn btn-ghost" onClick={() => chooseDesign(selectedItem.id)}>加下一版…</button>}
                {mayRemove(selectedItem) && <button className="btn btn-ghost" onClick={() => remove(selectedItem)}>{trial ? 'Delete' : '刪除'}</button>}
              </div>
            );
          })()}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addDesign(f, designParent.current); }} />
          {board.notice && <div className="float toast" role="status">{board.notice}</div>}
          {cards.length === 0 && !layout && (
            <div className="canvas-empty">
              <strong>{trial ? 'Double-click the canvas to add a sticky note' : '在空白處按兩下，寫下第一張便利貼'}</strong>
              {trial ? 'You can also use Add sticky note in the toolbar.' : '也可以用上方工具列新增。寫好後點空白處，組員就能看到。'}
            </div>
          )}
        </>
      )}
    />
  );
}
