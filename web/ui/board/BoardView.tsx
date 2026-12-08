import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { WorkItem } from '../types.ts';
import { InfiniteCanvas, type CanvasApi } from './InfiniteCanvas.tsx';
import {
  addLink, addNote, agentCards, canLink, cardRects, linkPath, moveCard, NOTE_H, NOTE_W, parseBoard, removeLink, removeNote,
  STAGE_LABEL, updateNote, type BoardState, type LinkKind, type NoteColor,
} from './model.ts';
import type { Point, Rect } from './viewport.ts';

const STORAGE_KEY = 'hub-board:v1';
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

type Drag = { id: string; pointer: number; start: Point; origin: Point; moved: boolean };
type Connect = { from: string; to: Point; over: string | null };
type Pending = { from: string; to: string; at: Point };

export function BoardView({ items, bg, onOpenItem }: { items: WorkItem[]; bg: 'white' | 'paper'; onOpenItem: (id: string) => void }) {
  const [board, setBoard] = useState<BoardState>(() => parseBoard(localStorage.getItem(STORAGE_KEY)));
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedLink, setSelectedLink] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [connect, setConnect] = useState<Connect | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const apiRef = useRef<CanvasApi | null>(null);

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(board)); }, [board]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2400); return () => clearTimeout(t); }, [toast]);

  const cards = useMemo(() => agentCards(items), [items]);
  const rects = useMemo(() => {
    const map = new Map<string, Rect & { kind: string }>();
    for (const r of cardRects(cards, board)) map.set(r.id, { ...r, kind: 'card' });
    for (const n of board.notes) map.set(n.id, { x: n.x, y: n.y, w: NOTE_W, h: NOTE_H, kind: 'note' });
    if (drag?.moved) {
      const r = map.get(drag.id);
      if (r) map.set(drag.id, { ...r, x: drag.origin.x, y: drag.origin.y });
    }
    return map;
  }, [cards, board, drag]);
  const rectList = useMemo(() => [...rects.values()], [rects]);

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
    e.stopPropagation();
    setSelected(id);
    setSelectedLink(null);
    setPending(null);
    const r = rects.get(id);
    if (!r) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id, pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin: { x: r.x, y: r.y }, moved: false });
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
      setBoard((b) => (note ? updateNote(b, drag.id, { x: Math.round(drag.origin.x), y: Math.round(drag.origin.y) }) : moveCard(b, drag.id, drag.origin)));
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
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (editing) return;
    if (e.key === 'Escape') { setPending(null); setSelected(null); setSelectedLink(null); }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedLink) { setBoard((b) => removeLink(b, selectedLink)); setSelectedLink(null); e.preventDefault(); }
      else if (selected?.startsWith('note-')) { setBoard((b) => removeNote(b, selected)); setSelected(null); e.preventDefault(); }
    }
  }

  const handles = (r: Rect): Array<[string, Point]> => [
    ['上', { x: r.x + r.w / 2, y: r.y }], ['右', { x: r.x + r.w, y: r.y + r.h / 2 }],
    ['下', { x: r.x + r.w / 2, y: r.y + r.h }], ['左', { x: r.x, y: r.y + r.h / 2 }],
  ];
  const selRect = selected ? rects.get(selected) : undefined;
  const linkObj = selectedLink ? board.links.find((l) => l.id === selectedLink) : undefined;

  return (
    <InfiniteCanvas
      label="團隊看板"
      bg={bg}
      rects={rectList}
      className={connect ? 'connecting' : ''}
      onBackgroundDown={() => { setSelected(null); setSelectedLink(null); setPending(null); setEditing(null); }}
      onKeyDown={onKey}
      world={(api) => {
        apiRef.current = api;
        return (
          <>
            <svg className="edges" aria-hidden="true">
              {board.links.map((l) => {
                const a = rects.get(l.from), b = rects.get(l.to);
                if (!a || !b) return null;
                const { d } = linkPath(a, b);
                return (
                  <g key={l.id}>
                    <path className={`line ${l.kind}`} d={d} style={{ strokeWidth: selectedLink === l.id ? 2.6 : undefined }} />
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
                  <span className="card-task muted" style={{ fontSize: 12 }} title={c.latest.summary}>{c.latest.summary}</span>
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
              <button key={side} className="handle" aria-label={`從${side}邊拉線`} style={{ left: p.x, top: p.y, width: 14 / api.viewport.zoom, height: 14 / api.viewport.zoom, margin: `${-7 / api.viewport.zoom}px 0 0 ${-7 / api.viewport.zoom}px` }}
                onPointerDown={(e) => startConnect(e, selected!)} />
            ))}
          </>
        );
      }}
      overlay={(api) => (
        <>
          <div className="local-note">連線和便利貼只存在這個瀏覽器</div>
          <div className="float" style={{ top: 12, right: 12 }} onPointerDown={(e) => e.stopPropagation()}>
            <button className="btn btn-ghost" onClick={newNote}>＋ 便利貼</button>
          </div>
          {pending && (() => {
            const p = api.toLocal(pending.at);
            return (
              <div className="float" role="dialog" aria-label="選擇連線種類" style={{ left: p.x + 8, top: p.y + 8 }} onPointerDown={(e) => e.stopPropagation()}>
                <span className="label">放開來連結：</span>
                <button className="btn btn-ghost pick-blocks" autoFocus onClick={() => finishLink('blocks')}>擋住</button>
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
                <button className="btn btn-ghost" onClick={() => setBoard((s) => ({ ...s, links: s.links.map((l) => (l.id === linkObj.id ? { ...l, kind: l.kind === 'blocks' ? 'refs' : 'blocks' } : l)) }))}>
                  改成{linkObj.kind === 'blocks' ? '參考' : '擋住'}
                </button>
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
          {toast && <div className="float" role="status" style={{ left: '50%', top: 48, transform: 'translateX(-50%)', padding: '4px 12px' }}>{toast}</div>}
          {cards.length === 0 && board.notes.length === 0 && (
            <div className="canvas-empty"><strong>還沒有工作回報</strong>agent 送出第一筆交接或任務後，卡片會出現在這裡。</div>
          )}
        </>
      )}
    />
  );
}
