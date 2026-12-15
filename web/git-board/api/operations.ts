import { createHash } from 'node:crypto';
import { applyBoardOperation } from './board-operations.ts';

export * from './board-operations.ts';

export function applyOp(
  state: Parameters<typeof applyBoardOperation>[0],
  op: Parameters<typeof applyBoardOperation>[1],
  actor: Parameters<typeof applyBoardOperation>[2],
) {
  // Keep the keys stored by older versions, including undo operations in saved boards.
  return applyBoardOperation(state, op, actor, (actorId, opId) =>
    createHash('sha256').update(JSON.stringify([actorId, opId])).digest('hex'));
}
