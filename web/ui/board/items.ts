// Pure rules for the shared board: where an arrow leaves and enters a card, what a dragged arrow
// snaps to, and which link types the Hub accepts between two endpoints. Mirrors checkArrow in the
// Hub's git-board/api/operations.mjs so the UI never offers a link the server would reject.
import type { HubItem, Relation, Side } from './hub.ts';
import type { Point, Rect } from './viewport.ts';

export const CARD_TYPES = ['note', 'section', 'commit', 'design'] as const;
export const isCard = (i: HubItem) => (CARD_TYPES as readonly string[]).includes(i.type);
export const NOTE_SIZE = { w: 200, h: 112 };
export const DESIGN_SIZE = { w: 260, h: 300 };
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const VEC: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

export const rectOf = (i: HubItem): Rect => ({ x: i.x, y: i.y, w: i.w, h: i.h });

export function anchor(r: Rect, side: Side): Point {
  switch (side) {
    case 'top': return { x: r.x + r.w / 2, y: r.y };
    case 'right': return { x: r.x + r.w, y: r.y + r.h / 2 };
    case 'bottom': return { x: r.x + r.w / 2, y: r.y + r.h };
    case 'left': return { x: r.x, y: r.y + r.h / 2 };
  }
}

/** Where the four outward arrows sit on a selected card. */
export const handlePoint = (r: Rect, side: Side, gap = 20): Point => {
  const a = anchor(r, side);
  return { x: a.x + VEC[side].x * gap, y: a.y + VEC[side].y * gap };
};

export function nearestSide(r: Rect, p: Point): Side {
  let best: Side = 'left', d = Infinity;
  for (const s of SIDES) {
    const a = anchor(r, s);
    const dist = Math.hypot(a.x - p.x, a.y - p.y);
    if (dist < d) { d = dist; best = s; }
  }
  return best;
}

/** Sides that face each other, for arrows saved without sides (older clients, agents). */
export function facingSides(a: Rect, b: Rect): [Side, Side] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

/**
 * A curve that leaves `from` heading out of `fromSide` and, when `toSide` is known, arrives heading
 * into that side, so the arrowhead points the way the person dragged it.
 */
export function sidePath(from: Point, fromSide: Side, to: Point, toSide?: Side | null): { d: string; mid: Point } {
  const k = Math.max(36, Math.hypot(to.x - from.x, to.y - from.y) / 2.4);
  const c1 = { x: from.x + VEC[fromSide].x * k, y: from.y + VEC[fromSide].y * k };
  const c2 = toSide ? { x: to.x + VEC[toSide].x * k, y: to.y + VEC[toSide].y * k } : to;
  const mid = {
    x: 0.125 * from.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * to.x,
    y: 0.125 * from.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * to.y,
  };
  return { d: `M${from.x} ${from.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${to.x} ${to.y}`, mid };
}

export type SnapTarget = { kind: 'card'; id: string; side: Side; point: Point } | { kind: 'commit'; sha: string; point: Point };

/**
 * What a dragged arrow end would attach to. Commit dots win when the pointer is on one (they are
 * small); otherwise the card under or near the pointer, at the side closest to it.
 */
export function snapTarget(p: Point, cards: Array<{ id: string; rect: Rect }>, commits: Array<{ sha: string; point: Point }>, margin: number, sourceId: string): SnapTarget | null {
  let best: SnapTarget | null = null, bestD = Infinity;
  for (const c of commits) {
    const d = Math.hypot(c.point.x - p.x, c.point.y - p.y);
    if (d <= margin && d < bestD) { bestD = d; best = { kind: 'commit', sha: c.sha, point: c.point }; }
  }
  if (best) return best;
  for (const c of cards) {
    if (c.id === sourceId) continue;
    const r = c.rect;
    const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
    const d = Math.hypot(dx, dy);
    if (d <= margin && d < bestD) {
      bestD = d;
      const side = nearestSide(r, p);
      best = { kind: 'card', id: c.id, side, point: anchor(r, side) };
    }
  }
  return best;
}

/** Link types the Hub accepts from `source` to `target`; empty means it would refuse the arrow. */
export function linkChoices(source: HubItem, target: HubItem | { sha: string }): Relation[] {
  if ('sha' in target && !('type' in target)) return source.type === 'note' || source.type === 'design' ? ['reference'] : [];
  const t = target as HubItem;
  if (t.id === source.id || !isCard(source) || !isCard(t)) return [];
  if (source.type === 'commit' || t.type === 'commit') return ['reference'];
  const out: Relation[] = ['blocks', 'reference'];
  if (source.design && t.design && source.design.series === t.design.series && source.design.version < t.design.version) out.push('version');
  return out;
}

export function arrowItem(id: string, source: HubItem, fromSide: Side, target: SnapTarget, relation: Relation): HubItem {
  const dashed = relation === 'reference';
  return {
    id, type: 'arrow', x: 0, y: 0, w: 0, h: 0, text: '', tags: [], version: 0,
    fromId: source.id, fromSide, relation, dashed,
    ...(target.kind === 'card' ? { toId: target.id, toSide: target.side } : { toSha: target.sha }),
  };
}

export const RELATION_LABEL: Record<Relation, string> = { blocks: '擋住', reference: '參考', version: '下一版' };

/** The Hub has no note colour field, so the colour comes from the id and is the same everywhere. */
export function noteColor(id: string): 'yellow' | 'green' | 'blue' {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (['yellow', 'green', 'blue'] as const)[h % 3];
}

/**
 * Geometry of a saved arrow from the endpoints' current positions, so moving a card (or panning the
 * whole board) keeps both ends attached. Commit ends attach to the commit dot itself.
 */
export function arrowPath(item: HubItem, rect: (id: string) => Rect | undefined, dot: (sha: string) => Point | undefined): { d: string; mid: Point; start: Point; end: Point } | null {
  const a = item.fromId ? rect(item.fromId) : undefined, pa = item.fromSha ? dot(item.fromSha) : undefined;
  const b = item.toId ? rect(item.toId) : undefined, pb = item.toSha ? dot(item.toSha) : undefined;
  if (a && b) {
    const [fs, ts] = item.fromSide && item.toSide ? [item.fromSide, item.toSide] : facingSides(a, b);
    const start = anchor(a, item.fromSide ?? fs), end = anchor(b, item.toSide ?? ts);
    return { ...sidePath(start, item.fromSide ?? fs, end, item.toSide ?? ts), start, end };
  }
  if (a && pb) {
    const fs = item.fromSide ?? nearestSide(a, pb), start = anchor(a, fs);
    return { ...sidePath(start, fs, pb, null), start, end: pb };
  }
  if (pa && b) {
    const ts = item.toSide ?? nearestSide(b, pa), end = anchor(b, ts);
    return { ...sidePath(end, ts, pa, null), start: pa, end };
  }
  return null;
}
