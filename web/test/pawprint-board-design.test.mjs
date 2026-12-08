import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOp, snapshot } from '../git-board/api/operations.mjs';

const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==';
const actor = { id: 'owner', name: 'Owner' };
const commit = '11'.repeat(20);
const board = () => ({
  boardId: 'main', revision: 0, items: [], conflicts: [],
  git: { total: 1 }, gitCache: { commits: [{ sha: commit }] },
});
const design = (id, image = img) => ({
  id, type: 'design', text: id, x: 5, y: 10, w: 240, h: 180,
  design: { image, date: '2026-12-09', reason: '圖像驗收', version: 1, series: id },
});
function op(state, type, data, opId = String(state.revision + 1)) {
  return applyOp(state, { opId, baseRevision: state.revision, kind: type, ...data }, actor);
}

test('design versions are numbered and linked atomically even when a client retries or adds from an older version', () => {
  const state = board();
  assert.equal(op(state, 'design-add', { item: design('v1') }), 200);
  assert.equal(op(state, 'design-add', { item: design('v2'), previousId: 'v1' }, 'retryable-request'), 200);
  assert.equal(op(state, 'design-add', { item: design('v2'), previousId: 'v1' }, 'retryable-request'), 200);
  assert.equal(op(state, 'design-add', { item: design('v3'), previousId: 'v2' }), 200);
  const cards = state.items.filter(item => item.type === 'design');
  const links = state.items.filter(item => item.type === 'arrow');
  assert.deepEqual(cards.map(card => card.design.version), [1, 2, 3]);
  assert.deepEqual(links.map(link => [link.fromId, link.toId, link.fromSide, link.toSide]), [
    ['v1', 'v2', 'right', 'left'], ['v2', 'v3', 'right', 'left'],
  ]);
  const v2 = cards[1];
  assert.equal(op(state, 'upsert', { item: { ...v2, y: 91 }, expectedVersion: 1 }), 200);
  assert.equal(snapshot(state).items.find(item => item.id === 'v2').y, 91);
  assert.equal(snapshot(state).items.filter(item => item.relation === 'version').length, 2);
  const reference = { id: 'ref', type: 'arrow', fromId: 'v2', toSha: commit, fromSide: 'left', relation: 'reference' };
  assert.equal(op(state, 'upsert', { item: reference }), 200);
  state.gitCache.commits = [];
  assert.equal(snapshot(state).items.find(item => item.id === 'ref').toSha, commit);
  const v4 = design('v4');
  assert.throws(() => op(state, 'design-add', { item: v4, previousId: 'missing' }), { status: 404 });
  assert.equal(state.items.some(item => item.id === v4.id), false);
});

test('design image payloads are bounded and only raster previews enter the whiteboard', () => {
  const state = board();
  const disguisedSvg = 'data:image/png;base64,' + Buffer.from('<svg></svg>').toString('base64');
  assert.throws(() => op(state, 'design-add', { item: design('a', disguisedSvg) }), { status: 400 });
  assert.deepEqual(state.items, []);
});
