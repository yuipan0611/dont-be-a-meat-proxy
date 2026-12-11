import { createHash, randomUUID } from 'node:crypto';

// Board items and state as stored in the board snapshot. Operations come from clients as JSON
// and are checked field by field below, so they stay loosely typed (Input).
type Input = { readonly [key: string]: any };
export interface Actor { readonly id: string; readonly name: string }
export interface DesignDetails { image: string; date: string; reason: string; series: string; version: number }
export interface Reply { id: string; authorId: string; authorName: string; body: string; createdAt: string }
export interface BoardItem {
  id: string; type: string; text: string; tags: string[];
  x: number; y: number; w: number; h: number;
  version: number; replies?: Reply[]; ownerId?: string;
  pinSha?: string; pinned?: boolean; sha?: string; design?: DesignDetails;
  fromId?: string; toId?: string; fromSha?: string; toSha?: string; fromSide?: string; toSide?: string;
  dashed?: boolean; relation?: string; points?: { x: number; y: number }[];
}
interface Tombstone { version: number; revision: number; deleteKey: string; item: BoardItem; index: number }
interface SectionMove { id: string; dx: number; dy: number; ids: string[]; afterVersions: Record<string, number> }
export interface BoardState {
  boardId?: string;
  revision: number;
  items: BoardItem[];
  conflicts: unknown[];
  operations?: Record<string, number>;
  deletions?: Record<string, Tombstone>;
  sectionMoves?: Record<string, SectionMove>;
  gitCache?: { commits: { sha: string }[] } | null;
  graphOrigin?: { x: number; y: number };
  git?: unknown;
}

export function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(value)) fail(400, 'Invalid identifier');
  return value;
}

function string(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max || value.includes('\0') || !value.isWellFormed()) fail(400, 'Invalid text');
  return value;
}

function coord(value: unknown): number {
  if (!Number.isFinite(value)) fail(400, 'Invalid coordinate');
  return value as number;
}

function natural(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) fail(400, 'Invalid revision or version');
  return value as number;
}

function sha(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value)) fail(400, 'Invalid SHA');
  return value.toLowerCase();
}

const cardTypes = ['note', 'section', 'commit', 'design'];
const directions = ['top', 'right', 'bottom', 'left'];
const designLimit = 512 * 1024;

function designImage(source: unknown): string {
  const data = string(source, designLimit);
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match) fail(400, 'Expected a PNG, JPEG or WebP preview');
  const bytes = Buffer.from(match[2], 'base64');
  const mime = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'png'
    : bytes.subarray(0, 3).equals(Buffer.from([255,216,255])) ? 'jpeg'
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
  if (mime !== match[1]) fail(400, 'Invalid design preview');
  return data;
}

function designDetails(input: Input): DesignDetails {
  if (!input || typeof input !== 'object') fail(400, 'Design details required');
  const date = string(input.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) fail(400, 'Invalid design date');
  return {
    image: designImage(input.image), date, reason: string(input.reason ?? '', 4000),
    series: id(input.series), version: natural(input.version),
  };
}

function content(input: Input): BoardItem {
  if (!input || ![...cardTypes,'arrow','stroke'].includes(input.type)) fail(400, 'Invalid item type');
  const item: Record<string, any> = { id: id(input.id), type: input.type, text: string(input.text ?? '', 65536), tags: [] };
  const node = cardTypes.includes(item.type);
  for (const [key, fallback] of Object.entries({x:0, y:0, w:node ? 220 : 0, h:node ? 120 : 0})) {
    item[key] = coord(input[key] ?? fallback);
    if ((key === 'w' || key === 'h') && item[key] < 0) fail(400, 'Negative size');
  }
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags) || input.tags.length > 128) fail(400, 'Invalid tags');
    item.tags = input.tags.map((tag: unknown) => string(tag, 128));
  }
  if (input.pinSha) item.pinSha = sha(input.pinSha);
  if (input.type === 'note' && input.pinned === true) item.pinned = true;
  if (input.type === 'commit') item.sha = sha(input.sha);
  if (input.type === 'design') item.design = designDetails(input.design);
  if (input.type === 'arrow') {
    for (const end of ['from', 'to']) {
      if (input[end + 'Sha'] !== undefined) {
        if (input[end + 'Id'] !== undefined) fail(400, 'Ambiguous arrow endpoint');
        item[end + 'Sha'] = sha(input[end + 'Sha']);
      } else {
        item[end + 'Id'] = id(input[end + 'Id']);
      }
    }
    item.dashed = input.dashed === true;
    if (input.relation !== undefined) {
      if (!['blocks', 'reference', 'version'].includes(input.relation)) fail(400, 'Invalid arrow relation');
      item.relation = input.relation;
    }
    for (const side of ['fromSide', 'toSide']) {
      if (input[side] === undefined) continue;
      if (!directions.includes(input[side])) fail(400, 'Invalid arrow side');
      item[side] = input[side];
    }
  }
  if (input.type === 'stroke') {
    if (!Array.isArray(input.points) || !input.points.length || input.points.length > 16384) fail(400, 'Invalid points');
    item.points = input.points.map((p: Input | null) => ({ x: coord(p?.x), y: coord(p?.y) }));
  }
  return item as BoardItem;
}

function operationKey(actorId: string, opId: string): string {
  return createHash('sha256').update(JSON.stringify([actorId, opId])).digest('hex');
}

export function graphOrigin({ items }: { items: BoardItem[] }): { x: number; y: number } {
  let right = -Infinity, top = Infinity;
  for (const item of items) {
    if (!cardTypes.includes(item.type)) continue;
    right = Math.max(right, item.x + item.w);
    top = Math.min(top, item.y);
  }
  return Number.isFinite(right) ? { x: right + 100, y: top } : { x: 0, y: 0 };
}

function checkArrow(state: BoardState, proposed: BoardItem, current: BoardItem | null): void {
  const types = cardTypes;
  const endpoint = (end: 'from' | 'to') => {
    const oid = proposed[(end + 'Sha') as 'fromSha' | 'toSha'];
    if (oid) {
      // Existing links retain their SHA even if a refreshed Git snapshot omits it.
      if (oid === current?.[(end + 'Sha') as 'fromSha' | 'toSha'] || state.gitCache?.commits.some(commit => commit.sha === oid)) {
        return 'git';
      }
    } else {
      return state.items.find(item => item.id === proposed[(end + 'Id') as 'fromId' | 'toId'])?.type;
    }
  };
  const from = endpoint('from');
  const to = endpoint('to');
  const usesGit = proposed.fromSha || proposed.toSha;
  const valid = usesGit
    ? (from === 'git' && ['note','design'].includes(to!)) || (['note','design'].includes(from!) && to === 'git')
    : proposed.fromId !== proposed.toId && types.includes(from!) && types.includes(to!);
  if (!valid) fail(400, 'Invalid arrow endpoints');
  if (proposed.relation === 'version') {
    const a = state.items.find(item => item.id === proposed.fromId)?.design;
    const b = state.items.find(item => item.id === proposed.toId)?.design;
    if (!a || !b || a.series !== b.series || a.version >= b.version) fail(400, 'Invalid design version direction');
  }
  if (usesGit || from === 'commit' || to === 'commit' || proposed.relation === 'reference') {
    proposed.dashed = true;
    if (proposed.relation) proposed.relation = 'reference';
  }
}

function makeDesign(state: BoardState, op: Input, item: BoardItem): void {
  if (state.items.some(card => card.id === item.id) || state.deletions?.['#' + item.id]) fail(409, 'Design already exists');
  const all = state.items.filter(card => card.type === 'design');
  const imageBytes = all.reduce((total, card) => total + card.design!.image.length, item.design!.image.length);
  if (imageBytes > 3 * 1024 * 1024) fail(413, 'Design previews exceed 3 MiB on this board');
  const parent = op.previousId ? all.find(card => card.id === id(op.previousId)) : null;
  if (op.previousId && !parent) fail(404, 'Previous design not found');
  item.design!.series = parent?.design!.series ?? item.id;
  const series = all.filter(card => card.design!.series === item.design!.series);
  item.design!.version = 1 + Math.max(0, ...series.map(card => card.design!.version));
  if (parent) {
    item.x = Math.max(...series.map(card => card.x + card.w)) + 68;
    item.y = parent.y;
  }
  item.version = 1;
  item.replies = [];
  state.items.push(item);
  if (parent) state.items.push({
    id: randomUUID(), type: 'arrow', relation: 'version', fromId: parent.id, toId: item.id,
    fromSide: 'right', toSide: 'left', dashed: false,
    x: 0, y: 0, w: 0, h: 0, text: '', tags: [], version: 1, replies: [],
  });
}

function moveSection(state: BoardState, op: Input, actor: Actor, key: string): number {
  const sectionId = id(op.id);
  const dx = coord(op.dx), dy = coord(op.dy);
  const versions = op.expectedVersions;
  if (!versions || typeof versions !== 'object' || Array.isArray(versions) || !Object.hasOwn(versions,sectionId)) {
    fail(400, 'Section and member versions required');
  }
  const ids = Object.keys(versions);
  for (const itemId of ids) { id(itemId); natural(versions[itemId]); }
  const section = state.items.find(i => i.id === sectionId);
  if (section && section.type !== 'section') fail(400, 'Move target must be a section');
  let members: BoardItem[], prior: SectionMove | undefined;
  if (op.undoOf !== undefined) {
    prior = state.sectionMoves?.[operationKey(actor.id,id(op.undoOf))];
    if (!prior || prior.id !== sectionId || prior.dx !== -dx || prior.dy !== -dy) fail(400, 'Invalid inverse move');
    if (ids.length !== prior.ids.length || !prior.ids.every(i => Object.hasOwn(versions,i))) fail(400,'Invalid inverse members');
    members = state.items.filter(i => Object.hasOwn(versions,i.id));
  } else {
    members = section ? state.items.filter(i => i.id === sectionId || (cardTypes.includes(i.type)
      && i.x >= section.x && i.y >= section.y && i.x+i.w <= section.x+section.w && i.y+i.h <= section.y+section.h)) : [];
  }
  const translated = (i: BoardItem) => ({ ...i, x:coord(i.x+dx), y:coord(i.y+dy) });
  if (!section || members.length !== ids.length || !members.every(i => Object.hasOwn(versions,i.id) && versions[i.id] === i.version
    && (!prior || prior.afterVersions[i.id] === i.version))) {
    const relevantIds = new Set([...ids, ...members.map(i=>i.id)]);
    state.conflicts.push({ id:randomUUID(), itemId:sectionId, kind:op.kind, authorId:actor.id, authorName:actor.name,
      createdAt:new Date().toISOString(), current:{items:structuredClone(state.items.filter(i => relevantIds.has(i.id)))},
      proposed:{id:sectionId, dx, dy, expectedVersions:versions, items:state.items.filter(i=>Object.hasOwn(versions,i.id)).map(translated)} });
    return 409;
  }
  for (const item of members) Object.assign(item, translated(item), {version:item.version+1});
  (state.sectionMoves ??= {})[key] = { id:sectionId, dx, dy, ids, afterVersions:Object.fromEntries(members.map(i=>[i.id,i.version])) };
  return 200;
}

export function applyOp(state: BoardState, op: Input, actor: Actor): number {
  if (!op || typeof op !== 'object') fail(400, 'Expected an operation');
  const opId = id(op.opId);
  const key = operationKey(actor.id, opId);
  state.operations ??= {};
  const previous = state.operations[key];
  if (previous) return previous;
  if (state.gitCache?.commits.length) state.graphOrigin ??= graphOrigin(state);
  const base = natural(op.baseRevision);
  if (base > state.revision) fail(400, 'Unknown base revision');
  const proposed = op.kind === 'upsert' || op.kind === 'design-add' ? content(op.item) : null;
  const itemId = proposed?.id ?? id(op.id);
  const index = state.items.findIndex(i => i.id === itemId);
  const current = state.items[index] ?? null;
  const tombstoneKey = '#' + itemId;
  const tombstone = state.deletions?.[tombstoneKey];
  let status = 200;
  if (op.kind === 'design-add') {
    if (proposed!.type !== 'design') fail(400, 'Expected a design card');
    makeDesign(state, op, proposed!);
  } else if (op.kind === 'move-section') {
    status = moveSection(state,op,actor,key);
  } else if (op.kind === 'restore') {
    const undoOf = id(op.undoOf);
    const expected = natural(op.expectedVersion);
    if (current || !tombstone?.item || tombstone.deleteKey !== operationKey(actor.id, undoOf)
        || expected !== tombstone.version || base < tombstone.revision) {
      state.conflicts.push({ id: randomUUID(), itemId, kind: op.kind, current: structuredClone(current),
        proposed: {id:itemId, undoOf, expectedVersion:expected}, authorId:actor.id, authorName:actor.name,
        createdAt:new Date().toISOString() });
      status = 409;
    } else {
      const restored = { ...tombstone.item, version: tombstone.version + 1 };
      state.items.splice(tombstone.index, 0, restored);
      delete state.deletions![tombstoneKey];
    }
  } else if (op.kind === 'reply') {
    if (!current) fail(404, 'Reply target does not exist');
    const body = string(op.body, 16384);
    if (!body.trim()) fail(400, 'Empty reply');
    (current.replies ??= []).push({ id: randomUUID(), authorId: actor.id, authorName: actor.name, body, createdAt: new Date().toISOString() });
  } else if (op.kind === 'upsert' || op.kind === 'delete') {
    if (op.kind === 'delete' && current?.type === 'note' && current.ownerId && current.ownerId !== actor.id) {
      fail(403, 'Only the creator can delete this note');
    }
    const expected = natural(op.expectedVersion ?? (proposed ? 0 : undefined));
    if (expected !== (current?.version ?? 0) || (!current && tombstone && base < tombstone.revision)) {
      state.conflicts.push({ id: randomUUID(), itemId, kind: op.kind, current: structuredClone(current), proposed,
        authorId: actor.id, authorName: actor.name, createdAt: new Date().toISOString() });
      status = 409;
    } else if (proposed) {
      if (current && proposed.type !== current.type) fail(400, 'Item type cannot change');
      if (proposed.type === 'design') {
        if (!current || proposed.design!.image !== current.design!.image) fail(400, 'Create a new version for a different preview');
        proposed.design = { ...proposed.design!, series: current.design!.series, version: current.design!.version };
      }
      if (proposed.type === 'arrow') checkArrow(state, proposed, current);
      if (proposed.type === 'note') {
        const ownerId = current ? current.ownerId : actor.id;
        if (ownerId) proposed.ownerId = ownerId;
      }
      proposed.version = (current?.version ?? tombstone?.version ?? 0) + 1;
      proposed.replies = current?.replies ?? [];
      if (current) state.items[index] = proposed;
      else {
        if (tombstone) {
          // Reusing an ID creates a new node. Only undo revives its previous links.
          state.items = state.items.filter(item => item.type !== 'arrow' ||
            (item.fromId !== itemId && item.toId !== itemId));
          delete state.deletions![tombstoneKey];
        }
        state.items.push(proposed);
      }
    } else {
      if (!current) fail(404, 'Item does not exist');
      (state.deletions ??= {})[tombstoneKey] = { version: current.version, revision: state.revision + 1,
        deleteKey:key, item:current, index };
      state.items.splice(index, 1);
    }
  } else fail(400, 'Unknown operation');
  state.operations[key] = status;
  state.revision++;
  return status;
}

export function activeItems(state: BoardState): BoardItem[] {
  const ids = new Set(state.items.map(item => item.id));
  return state.items.filter(item => item.type !== 'arrow' ||
    ((!item.fromId || ids.has(item.fromId)) && (!item.toId || ids.has(item.toId))));
}

export function snapshot(state: BoardState, viewerId?: string) {
  const { boardId, revision, conflicts, git } = state;
  return {
    boardId, revision, items: activeItems(state), conflicts, git, viewerId,
    ...(git ? { graphOrigin: state.graphOrigin ?? graphOrigin(state) } : {})
  };
}
