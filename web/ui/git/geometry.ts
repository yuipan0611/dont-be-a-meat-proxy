// Where the cat-arm Git tree sits on the board. Pure, so the board and tests share one answer.
import type { Point, Rect } from '../board/viewport.ts';
import type { Arm, GitLayout, Merge } from './lanes.ts';

export const ROW_H = 34;
export const LANE_W = 70;
export const ARM_W = 24;
export const DOT = 12;
export const PAW_H = 30;
/** Git Graph columns to the right of the arms: description, date, author, commit. */
export const COLS = { desc: 540, date: 150, author: 130, hash: 90 };
export const TABLE_W = COLS.desc + COLS.date + COLS.author + COLS.hash;

export interface GitGeometry {
  origin: Point;
  commit: Map<string, Point>; // centre of each commit dot
  bounds: Rect;
  armX: (lane: number) => number;
  rowY: (row: number) => number;
  /** Path for a fork: straight down the branch's own lane, a rounded corner, then across to the commit it came from. */
  elbow: (arm: Arm) => string | null;
  /** Path for a merge: up the merged parent's lane, a rounded corner, then across into the merge commit. */
  merge: (m: Merge) => string | null;
  /** Left edge of the Git Graph columns. */
  tableX: number;
}

export function gitGeometry(layout: GitLayout, origin: Point): GitGeometry {
  const armX = (lane: number) => origin.x + lane * LANE_W;
  const rowY = (row: number) => origin.y + PAW_H + 20 + row * ROW_H;
  const commit = new Map(layout.commits.map((c) => [c.hash, { x: armX(c.lane), y: rowY(c.row) }]));
  const height = PAW_H + 20 + layout.commits.length * ROW_H + 40;
  const tableX = armX(layout.lanes - 1) + ARM_W / 2 + 28;
  const bounds = { x: origin.x - 40, y: origin.y - 10, w: tableX - origin.x + 40 + TABLE_W + 20, h: height };
  const r = 22;
  const elbow = (arm: Arm) => {
    if (!arm.join) return null;
    const x1 = armX(arm.lane), x0 = armX(arm.join.lane), y = rowY(arm.join.row);
    const s = Math.sign(x0 - x1) || 1;
    return `M${x1} ${rowY(arm.endRow)} L${x1} ${y - r} Q${x1} ${y} ${x1 + s * r} ${y} L${x0} ${y}`;
  };
  const merge = (m: Merge) => {
    const a = commit.get(m.from), b = commit.get(m.to);
    if (!a || !b) return null;
    if (a.x === b.x) return `M${a.x} ${a.y} L${b.x} ${b.y}`;
    const s = Math.sign(b.x - a.x);
    const rr = Math.min(r, Math.abs(a.y - b.y));
    return `M${a.x} ${a.y} L${a.x} ${b.y + rr} Q${a.x} ${b.y} ${a.x + s * rr} ${b.y} L${b.x} ${b.y}`;
  };
  return { origin, commit, bounds, armX, rowY, elbow, merge, tableX };
}
