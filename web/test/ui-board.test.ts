import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLink, agentCards, canLink, emptyBoard, linkPath, needsDecision, parseBoard, removeNote, addNote, moveCard, defaultPosition } from '../ui/board/model.ts';
import { fitRects, panBy, screenToWorld, worldToScreen, zoomAt, MAX_ZOOM, MIN_ZOOM } from '../ui/board/viewport.ts';
import { parseInvite } from '../ui/invite.ts';
import type { WorkItem } from '../ui/types.ts';

const item = (id: string, author: string, createdAt: string, extra: Partial<WorkItem> = {}): WorkItem => ({
  id, subject: `s${id}`, author, createdAt, kind: 'handoff', summary: '', text: '', unfinished: [], stage: 'in_progress',
  components: [], paths: [], links: [], hasCommit: false, verification: '', ...extra,
});

test('one card per agent, showing its newest report and a PR link first', () => {
  const cards = agentCards([
    item('1', 'B', '2026-12-01T00:00:00Z', { stage: 'completed' }),
    item('2', 'A', '2026-12-02T00:00:00Z', { links: ['https://github.com/o/r/issues/3', 'https://github.com/o/r/pull/9'] }),
    item('3', 'B', '2026-12-03T00:00:00Z', { stage: 'blocked' }),
  ]);
  assert.deepEqual(cards.map((c) => [c.author, c.latest.id, c.stage, c.count]), [['A', '2', 'in_progress', 1], ['B', '3', 'blocked', 2]]);
  assert.equal(cards[0].link, 'https://github.com/o/r/pull/9');
});

test('decision requests and blocked work wait on a person, newest first', () => {
  const asks = needsDecision([
    item('1', 'A', '2026-12-01T00:00:00Z', { kind: 'decision', stage: 'handoff' }),
    item('2', 'B', '2026-12-02T00:00:00Z', { stage: 'blocked' }),
    item('3', 'C', '2026-12-03T00:00:00Z', { stage: 'completed' }),
  ]);
  assert.deepEqual(asks.map((a) => a.id), ['2', '1']);
});

test('links: no self links, no duplicates in either direction', () => {
  let b = addLink(emptyBoard(), 'a', 'b', 'blocks', 'l1');
  assert.equal(b.links.length, 1);
  assert.equal(canLink(b, 'a', 'a').ok, false);
  assert.equal(canLink(b, 'b', 'a').ok, false);
  b = addLink(b, 'b', 'a', 'refs', 'l2');
  assert.equal(b.links.length, 1);
  assert.equal(canLink(b, 'a', 'c').ok, true);
});

test('removing a note removes the links that touch it', () => {
  let b = addNote(emptyBoard(), { id: 'note-1', text: '', color: 'yellow', x: 0, y: 0 });
  b = addLink(b, 'agent:A', 'note-1', 'refs', 'l1');
  b = removeNote(b, 'note-1');
  assert.deepEqual([b.notes.length, b.links.length], [0, 0]);
});

test('saved boards are validated; anything malformed starts fresh', () => {
  assert.deepEqual(parseBoard(null), emptyBoard());
  assert.deepEqual(parseBoard('{nope'), emptyBoard());
  assert.deepEqual(parseBoard(JSON.stringify({ version: 2 })), emptyBoard());
  const saved = moveCard(addLink(emptyBoard(), 'a', 'b', 'blocks', 'l1'), 'a', { x: -400.4, y: 1e4 });
  const raw = JSON.parse(JSON.stringify(saved));
  raw.links.push({ id: 'bad', from: 'a', to: 'c', kind: 'delete-everything' });
  raw.positions.b = { x: 'NaN', y: 1 };
  const back = parseBoard(JSON.stringify(raw));
  assert.deepEqual(back.positions, { a: { x: -400, y: 10000 } });
  assert.deepEqual(back.links.map((l) => l.id), ['l1']);
});

test('link path leaves the side facing the other box', () => {
  const a = { x: 0, y: 0, w: 100, h: 50 };
  assert.match(linkPath(a, { x: 300, y: 0, w: 100, h: 50 }).d, /^M100 25 /);
  assert.match(linkPath(a, { x: -300, y: 0, w: 100, h: 50 }).d, /^M0 25 /);
  assert.match(linkPath(a, { x: 0, y: 300, w: 100, h: 50 }).d, /^M50 50 /);
  assert.match(linkPath(a, { x: 0, y: -300, w: 100, h: 50 }).d, /^M50 0 /);
  assert.deepEqual(defaultPosition(4), { x: 336, y: 212 });
});

test('the board pans without limits in all four directions; zoom is clamped and keeps the anchor', () => {
  let v = { x: 0, y: 0, zoom: 1 };
  for (const [dx, dy] of [[1e6, 0], [-3e6, 0], [0, 1e6], [0, -3e6]]) v = panBy(v, dx, dy);
  assert.deepEqual(v, { x: -2e6, y: -2e6, zoom: 1 });
  const anchor = { x: 120, y: 80 };
  const before = screenToWorld(v, anchor);
  const z = zoomAt(v, anchor, 1.7);
  const after = worldToScreen(z, before);
  assert(Math.abs(after.x - anchor.x) < 1e-6 && Math.abs(after.y - anchor.y) < 1e-6);
  assert.equal(zoomAt(v, anchor, 100).zoom, MAX_ZOOM);
  assert.equal(zoomAt(v, anchor, 0.0001).zoom, MIN_ZOOM);
});

test('fit shows every card, including ones far up-left, without zooming past 100%', () => {
  const v = fitRects([{ x: -2000, y: -1500, w: 200, h: 100 }, { x: 800, y: 600, w: 200, h: 100 }], { w: 1000, h: 700 });
  const tl = worldToScreen(v, { x: -2000, y: -1500 }), br = worldToScreen(v, { x: 1000, y: 700 });
  assert(tl.x >= 0 && tl.y >= 0 && br.x <= 1000 && br.y <= 700);
  assert.equal(fitRects([{ x: 0, y: 0, w: 10, h: 10 }], { w: 1000, h: 700 }).zoom, 1);
});

test('invite codes come from links or bare codes', () => {
  assert.equal(parseInvite(' paw-7k2q '), 'PAW-7K2Q');
  assert.equal(parseInvite('https://hub.example/join/PAW-7K2Q'), 'PAW-7K2Q');
  assert.equal(parseInvite('https://hub.example/?invite=abc123'), 'ABC123');
  assert.equal(parseInvite('<script>'), null);
  assert.equal(parseInvite(''), null);
});

test('design version frames: titles count up, notes inside move with the frame, delete keeps notes', async () => {
  const m = await import('../ui/board/model.ts');
  let s = m.emptyBoard();
  assert.equal(m.nextFrameTitle(s), 'V1');
  s = m.addFrame(s, { id: 'frame-1', title: 'V1 · Thin link', x: 0, y: 0, w: m.FRAME_W, h: m.FRAME_H });
  assert.equal(m.nextFrameTitle(s), 'V2');
  assert.deepEqual(m.nextFramePosition(s, { x: 999, y: 999, w: 1, h: 1 }), { x: m.FRAME_W + 80, y: 0 });
  assert.deepEqual(m.nextFramePosition(m.emptyBoard(), { x: -100, y: 20, w: 500, h: 300 }), { x: 560, y: 20 });
  s = m.addNote(s, { id: 'note-in', text: '', color: 'yellow', x: 40, y: 80 });
  s = m.addNote(s, { id: 'note-out', text: '', color: 'yellow', x: 600, y: 80 });
  assert.deepEqual(m.notesInFrame(s, s.frames[0]), ['note-in']);
  s = m.addFrame(s, { id: 'frame-2', title: 'V2', x: 380, y: 0, w: m.FRAME_W, h: m.FRAME_H });
  s = m.addLink(s, 'frame-1', 'frame-2', 'next', 'l1');
  const round = m.parseBoard(JSON.stringify(s));
  assert.equal(round.frames.length, 2);
  assert.equal(round.links[0].kind, 'next');
  s = m.removeFrame(s, 'frame-1');
  assert.equal(s.links.length, 0);
  assert.equal(s.notes.length, 2);
  assert.deepEqual(m.parseBoard(JSON.stringify({ version: 1, positions: {}, links: [], notes: [] })).frames, []);
});

test('failed reports and blockers that need a person count as decisions', () => {
  const base = { subject: '', author: 'a', createdAt: '2026-12-09', summary: '', text: '', unfinished: [], components: [], paths: [], links: [], hasCommit: false, verification: '' };
  const asks = needsDecision([
    { ...base, id: '1', kind: 'handoff', stage: 'failed' },
    { ...base, id: '2', kind: 'handoff', stage: 'in_progress', blocker: { who: '組長', needs: null, needsHuman: true } },
    { ...base, id: '3', kind: 'handoff', stage: 'in_progress', blocker: { who: 'CI', needs: null, needsHuman: false } },
  ]);
  assert.deepEqual(asks.map((i) => i.id).sort(), ['1', '2']);
});

test('a frame grows to show a design image whole', async () => {
  const { frameSizeFor, fitSide } = await import('../ui/board/images.ts');
  assert.deepEqual(frameSizeFor({ w: 1600, h: 800 }), { w: 460, h: 276 });
  assert.equal(frameSizeFor({ w: 600, h: 1200 }).w, 300);
  assert.deepEqual(fitSide(3200, 1800), { w: 1600, h: 900 });
});

test('growing a frame pushes the frames on its right, with their notes', async () => {
  const m = await import('../ui/board/model.ts');
  let s = m.emptyBoard();
  s = m.addFrame(s, { id: 'frame-1', title: 'V1', x: 0, y: 0, w: 300, h: 380 });
  s = m.addFrame(s, { id: 'frame-2', title: 'V2', x: 380, y: 0, w: 300, h: 380 });
  s = m.addNote(s, { id: 'note-2', text: '', color: 'yellow', x: 420, y: 100 });
  s = m.resizeFrame(s, 'frame-1', { w: 460, h: 276 });
  assert.deepEqual([s.frames[0].w, s.frames[1].x, s.notes[0].x], [460, 540, 580]);
});

test('board storage is separated by user, team and board', async () => {
  const { boardStorageKey } = await import('../ui/board/model.ts');
  const keys = [boardStorageKey('1', 'team-a', 'main'), boardStorageKey('1', 'team-b', 'main'), boardStorageKey('1', 'team-a', 'v2'), boardStorageKey('2', 'team-a', 'main'), boardStorageKey(undefined, null, 'main')];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(boardStorageKey('1', 'team-a', 'main'), boardStorageKey('1', 'team-a', 'main'));
});
