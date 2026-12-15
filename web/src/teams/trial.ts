import { randomUUID } from 'node:crypto';
import { applyOp, type BoardState } from '../../git-board/api/operations.ts';
import { AccountError } from '../auth/store.ts';

export function importedTrial(items: unknown, actor: { id: string; name: string }): BoardState {
  if (!Array.isArray(items) || items.length > 100) throw new AccountError(400, 'You can save up to 100 items from the trial board.');
  const state: BoardState = { boardId: 'main', revision: 0, items: [], conflicts: [], git: null };
  const seen = new Set<string>();
  try {
    for (const item of items) {
      if (!item || !['note', 'arrow'].includes(item.type) || seen.has(item.id)) throw new Error('Invalid item');
      seen.add(item.id);
    }
    // Load cards before their edges. Revalidate geometry and endpoints in the shared board engine.
    for (const item of [...items.filter(item => item.type === 'note'), ...items.filter(item => item.type === 'arrow')]) {
      const fields = item.type === 'note'
        ? { id: item.id, type: 'note', text: item.text, x: item.x, y: item.y, w: item.w, h: item.h }
        : { id: item.id, type: 'arrow', fromId: item.fromId, toId: item.toId, fromSide: item.fromSide,
            toSide: item.toSide, relation: item.relation === 'blocks' ? 'blocks' : 'reference', dashed: item.dashed === true };
      if (applyOp(state, { kind: 'upsert', opId: randomUUID(), baseRevision: state.revision, item: fields }, actor) !== 200) {
        throw new Error('Conflicting trial item');
      }
    }
  } catch {
    throw new AccountError(400, 'Some notes or connections couldn’t be saved. Check them on the board and try again.');
  }
  state.revision = Math.max(1, state.revision);
  return state;
}
