// Where the cat-arm Git tree sits on the board. Pure, so the board and tests share one answer.
import type { Point, Rect } from '../board/viewport.ts';
import type { Arm, GitLayout } from './lanes.ts';

export const ROW_H = 52;
export const LANE_W = 110;
export const ARM_W = 40;
export const DOT = 18;
export const PAW_H = 44;

export interface GitGeometry {
  origin: Point;
  commit: Map<string, Point>; // centre of each commit dot
  bounds: Rect;
  armX: (lane: number) => number;
  rowY: (row: number) => number;
  /** Path for a fork: straight down the branch's own lane, a rounded corner, then across to the commit it came from. */
  elbow: (arm: Arm) => string | null;
}

export function gitGeometry(layout: GitLayout, origin: Point): GitGeometry {
  const armX = (lane: number) => origin.x + lane * LANE_W;
  const rowY = (row: number) => origin.y + PAW_H + 20 + row * ROW_H;
  const commit = new Map(layout.commits.map((c) => [c.hash, { x: armX(c.lane), y: rowY(c.row) }]));
  const height = PAW_H + 20 + layout.commits.length * ROW_H + 40;
  const bounds = { x: origin.x - 40, y: origin.y - 10, w: layout.lanes * LANE_W + 220, h: height };
  const r = 34;
  const elbow = (arm: Arm) => {
    if (!arm.join) return null;
    const x1 = armX(arm.lane), x0 = armX(arm.join.lane), y = rowY(arm.join.row);
    const s = Math.sign(x0 - x1) || 1;
    return `M${x1} ${rowY(arm.endRow)} L${x1} ${y - r} Q${x1} ${y} ${x1 + s * r} ${y} L${x0} ${y}`;
  };
  return { origin, commit, bounds, armX, rowY, elbow };
}
