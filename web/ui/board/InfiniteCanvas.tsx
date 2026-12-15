import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { boundsOf, fitRects, focusRect, panBy, screenToWorld, visibleWorld, zoomAt, type Inset, type Point, type Rect, type Viewport } from './viewport.ts';

export interface CanvasApi {
  viewport: Viewport;
  /** Client (page) coordinates to world coordinates. */
  toWorld: (clientX: number, clientY: number) => Point;
  /** World coordinates to coordinates inside the canvas box. */
  toLocal: (p: Point) => Point;
  size: { w: number; h: number };
  center: () => Point;
  focus: (point: Point) => void;
}

interface Props {
  label: string;
  english?: boolean;
  /** Everything on the board, used to fit the view and draw the minimap. */
  rects: Array<Rect & { kind?: string }>;
  world: (api: CanvasApi) => ReactNode;
  overlay?: (api: CanvasApi) => ReactNode;
  bg?: 'white' | 'paper';
  className?: string;
  onBackgroundDown?: () => void;
  onBackgroundDoubleClick?: (at: Point) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  /** Room kept free for floating UI when fitting the view. */
  fitInset?: Inset;
  startRect?: Rect;
  /** A camera saved earlier for this board; without one the view fits the content once. */
  initialViewport?: Viewport | null;
  onViewportChange?: (v: Viewport) => void;
}

const MM_W = 160, MM_H = 104;

export function InfiniteCanvas({ label, english = false, rects, world, overlay, bg = 'white', className = '', onBackgroundDown, onBackgroundDoubleClick, onKeyDown, fitInset, startRect, initialViewport, onViewportChange }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport>(() => initialViewport ?? { x: 48, y: 48, zoom: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [panning, setPanning] = useState(false);
  const pan = useRef<{ id: number; x: number; y: number } | null>(null);
  const fitted = useRef(Boolean(initialViewport));

  useEffect(() => { onViewportChange?.(viewport); }, [viewport]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => setViewport(fitRects(rects, size, fitInset ?? 48)), [rects, size, fitInset]);

  useEffect(() => {
    if (!fitted.current && size.w > 0 && rects.length > 0) {
      fitted.current = true;
      const inset = fitInset ?? { top: 48, right: 48, bottom: 48, left: 48 };
      const firstNote = size.w < 650 && rects.find(r => r.kind === 'note');
      const opening = startRect || firstNote;
      setViewport(opening ? focusRect(opening, size, inset) : fitRects(rects, size, inset));
    }
  }, [rects, size, fitInset, startRect]);

  // Wheel needs a non-passive listener so the page does not scroll with the board.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Element && e.target.closest('.board-details, textarea')) return;
      e.preventDefault();
      const box = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        setViewport((v) => zoomAt(v, { x: e.clientX - box.left, y: e.clientY - box.top }, Math.exp(-e.deltaY * 0.0025)));
      } else {
        setViewport((v) => panBy(v, -e.deltaX, -e.deltaY));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function focus(point: Point) {
    setViewport((v) => ({ ...v, x: size.w / 2 - point.x * v.zoom, y: size.h / 2 - point.y * v.zoom }));
  }

  const api: CanvasApi = {
    viewport,
    size,
    toWorld: (clientX, clientY) => {
      const box = ref.current?.getBoundingClientRect();
      return screenToWorld(viewport, { x: clientX - (box?.left ?? 0), y: clientY - (box?.top ?? 0) });
    },
    toLocal: (p) => ({ x: p.x * viewport.zoom + viewport.x, y: p.y * viewport.zoom + viewport.y }),
    center: () => screenToWorld(viewport, { x: size.w / 2, y: size.h / 2 }),
    focus,
  };

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target !== ref.current && !target.hasAttribute('data-canvas-bg')) return;
    e.preventDefault();
    onBackgroundDown?.();
    ref.current?.focus({ preventScroll: true });
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    ref.current?.setPointerCapture(e.pointerId);
    setPanning(true);
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const p = pan.current;
    if (!p || p.id !== e.pointerId) return;
    setViewport((v) => panBy(v, e.clientX - p.x, e.clientY - p.y));
    pan.current = { id: p.id, x: e.clientX, y: e.clientY };
  }
  function endPan(e: PointerEvent<HTMLDivElement>) {
    if (pan.current?.id !== e.pointerId) return;
    pan.current = null;
    setPanning(false);
  }
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(e);
    if (e.defaultPrevented || e.target !== ref.current) return;
    const step = 80;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) { e.preventDefault(); setViewport((v) => panBy(v, ...moves[e.key])); }
    else if (e.key === '+' || e.key === '=') setViewport((v) => zoomAt(v, { x: size.w / 2, y: size.h / 2 }, 1.2));
    else if (e.key === '-') setViewport((v) => zoomAt(v, { x: size.w / 2, y: size.h / 2 }, 1 / 1.2));
    else if (e.key === '0') fit();
  }

  // Minimap: the content plus what the screen shows, so you can see the view run past any edge.
  const view = visibleWorld(viewport, size);
  const grid = 20 * viewport.zoom * (viewport.zoom < 0.5 ? 4 : viewport.zoom < 0.8 ? 2 : 1);
  const all = boundsOf([...rects, view]);
  const mm = all ? Math.min((MM_W - 16) / Math.max(all.w, 1), (MM_H - 16) / Math.max(all.h, 1)) : 1;
  const mmX = (x: number) => 8 + (x - (all?.x ?? 0)) * mm + ((MM_W - 16) - (all?.w ?? 0) * mm) / 2;
  const mmY = (y: number) => 8 + (y - (all?.y ?? 0)) * mm + ((MM_H - 16) - (all?.h ?? 0) * mm) / 2;
  function jump(e: PointerEvent<HTMLDivElement>) {
    if (!all) return;
    const box = e.currentTarget.getBoundingClientRect();
    const wx = (e.clientX - box.left - mmX(all.x)) / mm + all.x;
    const wy = (e.clientY - box.top - mmY(all.y)) / mm + all.y;
    focus({ x: wx, y: wy });
  }

  return (
    <div
      ref={ref}
      className={`canvas ${panning ? 'panning' : ''} ${className}`}
      data-bg={bg}
      data-zoom={viewport.zoom.toFixed(3)}
      role="application"
      aria-label={english ? `${label}. Drag the background or use the arrow keys to pan. Press plus or minus to zoom, or 0 to fit the board.` : `${label}。拖曳空白處或用方向鍵往任何方向移動，按加號或減號縮放，按 0 全部顯示。`}
      tabIndex={0}
      style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${viewport.x}px ${viewport.y}px` }}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget || (e.target as Element).hasAttribute('data-canvas-bg')) {
          onBackgroundDoubleClick?.(api.toWorld(e.clientX, e.clientY));
        }
      }}
      onPointerMove={onPointerMove}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      onKeyDown={keys}
    >
      <div className="world" data-canvas-bg="" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}>
        {world(api)}
      </div>
      {overlay?.(api)}
      <div className="float zoombar" onPointerDown={(e) => e.stopPropagation()}>
        <button className="btn btn-ghost" aria-label={english ? 'Zoom out' : '縮小'} onClick={() => setViewport((v) => zoomAt(v, { x: size.w / 2, y: size.h / 2 }, 1 / 1.2))}>−</button>
        <span className="value" aria-live="polite">{Math.round(viewport.zoom * 100)}%</span>
        <button className="btn btn-ghost" aria-label={english ? 'Zoom in' : '放大'} onClick={() => setViewport((v) => zoomAt(v, { x: size.w / 2, y: size.h / 2 }, 1.2))}>＋</button>
        <button className="btn btn-ghost" onClick={fit}>{english ? 'Fit to view' : '全部顯示'}</button>
        <span className="tip">{english ? 'Drag the background to move around' : '拖曳空白處往任何方向移動'}</span>
      </div>
      {all && (
        <div className="minimap" role="img" aria-label={english ? 'Minimap. Click to jump to an area.' : '小地圖：點一下跳到那裡'} onPointerDown={(e) => { e.stopPropagation(); jump(e); }}>
          {rects.map((r, i) => (
            <span key={i} className={`mm-item ${r.kind === 'note' ? 'mm-note' : ''}`} style={{ left: mmX(r.x), top: mmY(r.y), width: Math.max(2, r.w * mm), height: Math.max(2, r.h * mm) }} />
          ))}
          <span className="mm-view" style={{ left: mmX(view.x), top: mmY(view.y), width: view.w * mm, height: view.h * mm }} />
        </div>
      )}
    </div>
  );
}
