import { applyBoardOperation, type BoardState } from '../../git-board/api/board-operations.ts';
import { HubError, type BoardSnapshot, type HubClient } from './hub.ts';

const storageKey = 'pawprint:trial:v1';
const actor = { id: 'visitor', name: '試用者' };
const unsupported = () => new HubError('invalid', null, '登入並儲存後即可使用這個功能。');

interface Trial {
  key: string;
  state: BoardState;
}

let memory: Trial | null = null;
let useMemory = false;

function welcome(): Trial {
  return {
    key: crypto.randomUUID(),
    state: {
      boardId: 'trial', revision: 1, conflicts: [], git: null,
      items: [
        { id: 'welcome-note', type: 'note', text: '拖動這張便利貼\n也可以雙擊修改文字。', x: 0, y: 0, w: 218, h: 127, version: 1, tags: [] },
        { id: 'add-note', type: 'note', text: '放進你的想法\n按工具列的「新增便利貼」。', x: 302, y: 0, w: 218, h: 127, version: 1, tags: [] },
        { id: 'reference-link', type: 'arrow', text: '', x: 0, y: 0, w: 0, h: 0, version: 1, tags: [],
          fromId: 'welcome-note', toId: 'add-note', fromSide: 'right', toSide: 'left', relation: 'reference' },
      ],
    },
  };
}

function store(trial: Trial) {
  memory = trial;
  if (!useMemory) {
    const { boardId, revision, items } = trial.state;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({
        key: trial.key, state: { boardId, revision, items, conflicts: [], git: null },
      }));
    }
    catch { useMemory = true; }
  }
}

function current(): Trial {
  if (memory) return memory;
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Trial | null;
    if (saved?.key && Array.isArray(saved.state?.items) && Number.isSafeInteger(saved.state.revision)) return (memory = saved);
  } catch { /* A fresh board remains usable when storage is unavailable. */ }
  const trial = welcome();
  store(trial);
  return trial;
}

export function canKeepTrialThroughLogin() {
  current();
  return !useMemory;
}

export function trialToSave() {
  const { key, state } = current();
  return { request: key, items: state.items };
}

export function clearTrial() {
  memory = null;
  try { sessionStorage.removeItem(storageKey); }
  catch { /* The in-memory copy was already cleared. */ }
}

export function createTrialClient(): HubClient {
  const snapshot = (state: BoardState): BoardSnapshot =>
    ({ ...structuredClone(state), boardId: 'trial', viewerId: actor.id, git: null } as BoardSnapshot);
  return {
    base: '/try', mock: 'local-trial',
    snapshot: async () => snapshot(current().state),
    live: () => () => {},
    git: async () => { throw unsupported(); },
    importGit: async () => { throw unsupported(); },
    async op(kind, fields, baseRevision, opId = crypto.randomUUID()) {
      const trial = current();
      const next = structuredClone(trial.state);
      let status;
      try {
        status = applyBoardOperation(next, { ...fields, kind, baseRevision, opId }, actor, (owner, id) => JSON.stringify([owner, id]));
      } catch {
        throw new HubError('invalid', null, '白板無法套用這次操作。');
      }
      if (next.items.length > 100) throw new HubError('invalid', null, '試用白板最多可放 100 個物件。');
      store({ ...trial, state: next });
      return { status: status === 409 ? 409 : 200, snapshot: snapshot(next) };
    },
  };
}
