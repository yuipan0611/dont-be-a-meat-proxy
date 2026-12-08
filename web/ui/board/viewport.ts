// Camera math for the infinite board. The world has no edges: panning is never clamped in any
// direction, only the zoom level is.

export interface Viewport {
  x: number; // screen offset of world origin
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.5;

export const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export function screenToWorld(v: Viewport, p: Point): Point {
  return { x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom };
}

export function worldToScreen(v: Viewport, p: Point): Point {
  return { x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y };
}

export function panBy(v: Viewport, dx: number, dy: number): Viewport {
  return { ...v, x: v.x + dx, y: v.y + dy };
}

/** Zoom around a screen point so the world point under it stays put. */
export function zoomAt(v: Viewport, anchor: Point, factor: number): Viewport {
  const zoom = clampZoom(v.zoom * factor);
  const world = screenToWorld(v, anchor);
  return { zoom, x: anchor.x - world.x * zoom, y: anchor.y - world.y * zoom };
}

export function boundsOf(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Camera that shows every rect inside a screen of the given size, never zooming past 100%. */
export function fitRects(rects: Rect[], size: { w: number; h: number }, padding = 48): Viewport {
  const b = boundsOf(rects);
  if (!b || size.w <= 0 || size.h <= 0) return { x: padding, y: padding, zoom: 1 };
  const zoom = clampZoom(Math.min(1, (size.w - padding * 2) / Math.max(b.w, 1), (size.h - padding * 2) / Math.max(b.h, 1)));
  return {
    zoom,
    x: (size.w - b.w * zoom) / 2 - b.x * zoom,
    y: (size.h - b.h * zoom) / 2 - b.y * zoom,
  };
}

/** The part of the world the screen currently shows. */
export function visibleWorld(v: Viewport, size: { w: number; h: number }): Rect {
  const a = screenToWorld(v, { x: 0, y: 0 });
  return { x: a.x, y: a.y, w: size.w / v.zoom, h: size.h / v.zoom };
}
