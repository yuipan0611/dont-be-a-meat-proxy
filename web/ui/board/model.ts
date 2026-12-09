// Board model: turns work reports into agent cards and keeps the person's own layout, links and
// sticky notes. The Hub API is read-only, so this layer lives in the browser only.
import type { Stage, WorkItem } from '../types.ts';
import type { Point, Rect } from './viewport.ts';

export const CARD_W = 240;
export const CARD_H = 124;
export const NOTE_W = 160;
export const NOTE_H = 96;

export const FRAME_W = 300;
export const FRAME_H = 380;

/** blocks / refs between cards and notes; next = the arrow from one design version frame to the next. */
export type LinkKind = 'blocks' | 'refs' | 'next';

export interface BoardLink {
  id: string;
  from: string;
  to: string;
  kind: LinkKind;
}

export type NoteColor = 'yellow' | 'green' | 'blue' | 'pink' | 'violet';

export interface BoardNote {
  id: string;
  text: string;
  color: NoteColor;
  x: number;
  y: number;
}

/** A design version frame ("V1 · Thin link"): an area on the board that holds notes and links to commits. */
export interface BoardFrame {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Key of a design image kept in this browser (ui/board/images.ts). TENTATIVE until the Hub stores images. */
  image?: string;
}

export interface BoardState {
  version: 1;
  positions: Record<string, Point>;
  links: BoardLink[];
  notes: BoardNote[];
  frames: BoardFrame[];
}

export interface AgentCard {
  id: string; // "agent:<author>"
  author: string;
  latest: WorkItem;
  count: number;
  stage: Stage;
  link: string | null;
}

export const STAGE_LABEL: Record<Stage, string> = {
  in_progress: '進行中',
  blocked: '卡住',
  failed: '回報失敗',
  handoff: '交接',
  completed: '完成',
  unreported: '未回報',
};

export const emptyBoard = (): BoardState => ({ version: 1, positions: {}, links: [], notes: [], frames: [] });

/** One card per agent: its newest report decides the status the card shows. */
export function agentCards(items: WorkItem[]): AgentCard[] {
  const byAuthor = new Map<string, WorkItem[]>();
  for (const item of items) {
    const list = byAuthor.get(item.author) ?? [];
    list.push(item);
    byAuthor.set(item.author, list);
  }
  const cards: AgentCard[] = [];
  for (const [author, list] of byAuthor) {
    const sorted = [...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const latest = sorted[0];
    cards.push({
      id: `agent:${author}`,
      author,
      latest,
      count: list.length,
      stage: latest.stage,
      link: latest.links.find((l) => /\/pull\//.test(l)) ?? latest.links[0] ?? null,
    });
  }
  return cards.sort((a, b) => a.author.localeCompare(b.author, 'zh-Hant'));
}

/** Reports that wait on a person: decisions and blocked work that is newer than any completion. */
export function needsDecision(items: WorkItem[]): WorkItem[] {
  return items
    .filter((i) => i.kind === 'decision' || i.stage === 'blocked' || i.stage === 'failed' || i.blocker?.needsHuman === true)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Default spot for a card that has never been placed: a three-column grid. */
export function defaultPosition(index: number): Point {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return { x: col * (CARD_W + 96), y: row * (CARD_H + 88) };
}

export function cardRects(cards: AgentCard[], state: BoardState): Array<Rect & { id: string }> {
  return cards.map((c, i) => ({ id: c.id, ...(state.positions[c.id] ?? defaultPosition(i)), w: CARD_W, h: CARD_H }));
}

export function moveCard(state: BoardState, id: string, to: Point): BoardState {
  return { ...state, positions: { ...state.positions, [id]: { x: Math.round(to.x), y: Math.round(to.y) } } };
}

export type LinkCheck = { ok: true } | { ok: false; reason: string };

export function canLink(state: BoardState, from: string, to: string): LinkCheck {
  if (from === to) return { ok: false, reason: '不能連到自己' };
  if (state.links.some((l) => (l.from === from && l.to === to) || (l.from === to && l.to === from)))
    return { ok: false, reason: '這兩張卡已經連在一起' };
  return { ok: true };
}

export function addLink(state: BoardState, from: string, to: string, kind: LinkKind, id: string): BoardState {
  const check = canLink(state, from, to);
  if (!check.ok) return state;
  return { ...state, links: [...state.links, { id, from, to, kind }] };
}

export function removeLink(state: BoardState, id: string): BoardState {
  return { ...state, links: state.links.filter((l) => l.id !== id) };
}

export function addNote(state: BoardState, note: BoardNote): BoardState {
  return { ...state, notes: [...state.notes, note] };
}

export function updateNote(state: BoardState, id: string, patch: Partial<Omit<BoardNote, 'id'>>): BoardState {
  return { ...state, notes: state.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

export function removeNote(state: BoardState, id: string): BoardState {
  return {
    ...state,
    notes: state.notes.filter((n) => n.id !== id),
    links: state.links.filter((l) => l.from !== id && l.to !== id),
  };
}

export function addFrame(state: BoardState, frame: BoardFrame): BoardState {
  return { ...state, frames: [...state.frames, frame] };
}

export function updateFrame(state: BoardState, id: string, patch: Partial<Omit<BoardFrame, 'id'>>): BoardState {
  return { ...state, frames: state.frames.map((f) => (f.id === id ? { ...f, ...patch } : f)) };
}

/** Resizes a frame; frames to its right (and the notes in them) shift by the change in width so nothing overlaps. */
export function resizeFrame(state: BoardState, id: string, size: { w: number; h: number }): BoardState {
  const f = state.frames.find((x) => x.id === id);
  if (!f) return state;
  const dw = size.w - f.w;
  let next = updateFrame(state, id, size);
  if (dw <= 0) return next;
  for (const o of state.frames) {
    if (o.id === id || o.x < f.x + f.w) continue;
    const inside = new Set(notesInFrame(state, o));
    next = updateFrame(next, o.id, { x: o.x + dw });
    next = { ...next, notes: next.notes.map((n) => (inside.has(n.id) ? { ...n, x: n.x + dw } : n)) };
  }
  return next;
}

/** Deleting a frame keeps the notes that were in it; only the frame and its links go. */
export function removeFrame(state: BoardState, id: string): BoardState {
  return { ...state, frames: state.frames.filter((f) => f.id !== id), links: state.links.filter((l) => l.from !== id && l.to !== id) };
}

/** "V1", "V2", ... the first number no frame title starts with yet. */
export function nextFrameTitle(state: BoardState): string {
  let n = 1;
  while (state.frames.some((f) => new RegExp(`^V${n}(\\D|$)`).test(f.title))) n++;
  return `V${n}`;
}

/** Where a new frame goes: right of the last frame, or (for the first one) right of everything else on the board. */
export function nextFramePosition(state: BoardState, occupied: Rect | null): Point {
  const last = state.frames.at(-1);
  if (last) return { x: last.x + last.w + 80, y: last.y };
  return occupied ? { x: Math.round(occupied.x + occupied.w + 160), y: Math.round(occupied.y) } : { x: 0, y: 0 };
}

/** Notes whose centre sits inside the frame move with it. */
export function notesInFrame(state: BoardState, frame: BoardFrame): string[] {
  return state.notes.filter((n) => {
    const cx = n.x + NOTE_W / 2, cy = n.y + NOTE_H / 2;
    return cx >= frame.x && cx <= frame.x + frame.w && cy >= frame.y && cy <= frame.y + frame.h;
  }).map((n) => n.id);
}

/** Accepts only a well-formed saved board; anything else starts fresh. */
export function parseBoard(raw: string | null): BoardState {
  if (!raw) return emptyBoard();
  try {
    const v = JSON.parse(raw) as Partial<BoardState>;
    if (v.version !== 1 || typeof v.positions !== 'object' || !Array.isArray(v.links) || !Array.isArray(v.notes)) return emptyBoard();
    const finite = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
    const positions: Record<string, Point> = {};
    for (const [k, p] of Object.entries(v.positions ?? {})) if (p && finite(p.x) && finite(p.y)) positions[k] = { x: p.x, y: p.y };
    const links = v.links.filter((l) => l && typeof l.id === 'string' && typeof l.from === 'string' && typeof l.to === 'string' && (l.kind === 'blocks' || l.kind === 'refs' || l.kind === 'next'));
    const colors: NoteColor[] = ['yellow', 'green', 'blue', 'pink', 'violet'];
    const notes = v.notes.filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string' && colors.includes(n.color) && finite(n.x) && finite(n.y));
    const frames = (Array.isArray(v.frames) ? v.frames : []).filter((f) => f && typeof f.id === 'string' && typeof f.title === 'string' && finite(f.x) && finite(f.y) && finite(f.w) && finite(f.h) && f.w > 0 && f.h > 0)
      .map((f) => (f.image === undefined || typeof f.image === 'string' ? f : { ...f, image: undefined }));
    return { version: 1, positions, links, notes, frames };
  } catch {
    return emptyBoard();
  }
}

/** Anchor points for a link: leave the side that faces the other box. */
export function linkPath(a: Rect, b: Rect): { d: string; mid: Point } {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const dx = bc.x - ac.x, dy = bc.y - ac.y;
  let p1: Point, p2: Point, c1: Point, c2: Point;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const s = Math.sign(dx) || 1;
    p1 = { x: ac.x + (s * a.w) / 2, y: ac.y };
    p2 = { x: bc.x - (s * b.w) / 2, y: bc.y };
    const k = Math.max(40, Math.abs(p2.x - p1.x) / 2);
    c1 = { x: p1.x + s * k, y: p1.y };
    c2 = { x: p2.x - s * k, y: p2.y };
  } else {
    const s = Math.sign(dy) || 1;
    p1 = { x: ac.x, y: ac.y + (s * a.h) / 2 };
    p2 = { x: bc.x, y: bc.y - (s * b.h) / 2 };
    const k = Math.max(40, Math.abs(p2.y - p1.y) / 2);
    c1 = { x: p1.x, y: p1.y + s * k };
    c2 = { x: p2.x, y: p2.y - s * k };
  }
  const mid = {
    x: 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x,
    y: 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y,
  };
  return { d: `M${p1.x} ${p1.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}`, mid };
}

/** Notes, frames and links are kept per user, team and board, so boards and accounts never share them. */
export function boardStorageKey(userId: string | undefined, teamId: string | null, boardId: string): string {
  return `hub-board:v2:${encodeURIComponent(userId ?? 'anon')}:${encodeURIComponent(teamId ?? '-')}:${encodeURIComponent(boardId)}`;
}
