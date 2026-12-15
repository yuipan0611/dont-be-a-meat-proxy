// Client for the Hub Git board contract (web/git-board/server.ts in the Hub repo):
//   personal  /api/git-boards/:boardId
//   team      /api/teams/:teamId/git-boards/main
// Each base serves GET (snapshot), GET /git, POST /ops and GET /events (SSE of snapshots).
// Nothing here invents data: every failure becomes a HubError the UI shows as it is.
import type { GitBoardPage } from '../types.ts';
import type { Point } from './viewport.ts';

export type Side = 'top' | 'right' | 'bottom' | 'left';
export type CardType = 'note' | 'section' | 'commit' | 'design';
export type ItemType = CardType | 'arrow' | 'stroke';
export type Relation = 'blocks' | 'reference' | 'version';

export interface DesignDetails {
  image: string; // data:image/(png|jpeg|webp);base64,...
  date: string; // YYYY-MM-DD
  reason: string;
  series: string;
  version: number;
}

export interface HubItem {
  id: string;
  type: ItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  tags: string[];
  version: number;
  replies?: BoardReply[];
  ownerId?: string;
  pinSha?: string;
  pinned?: boolean;
  sha?: string;
  design?: DesignDetails;
  fromId?: string;
  toId?: string;
  fromSha?: string;
  toSha?: string;
  dashed?: boolean;
  relation?: Relation;
  fromSide?: Side;
  toSide?: Side;
  points?: Point[];
}

export interface BoardReply {
  id: string;
  authorId: string;
  authorName?: string;
  body: string;
  createdAt: string;
}

export interface BoardSnapshot {
  boardId: string;
  revision: number;
  items: HubItem[];
  conflicts: unknown[];
  git: { remote: string | null; total: number; lastSyncAt: string | null } | null;
  viewerId?: string;
  graphOrigin?: Point;
}

export interface BoardRoute {
  teamId: string | null;
  boardId: string;
  localTrial?: boolean;
}

export const boardBase = (route: BoardRoute): string =>
  route.teamId ? `/api/teams/${encodeURIComponent(route.teamId)}/git-boards/main` : `/api/git-boards/${encodeURIComponent(route.boardId)}`;

export type HubErrorKind = 'unauthorized' | 'forbidden' | 'not-found' | 'invalid' | 'server' | 'network';

export class HubError extends Error {
  readonly kind: HubErrorKind;
  readonly status: number | null;
  constructor(kind: HubErrorKind, status: number | null, message: string) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

const MESSAGES: Record<HubErrorKind, string> = {
  unauthorized: '需要登入才能開這個白板。',
  forbidden: '你沒有這個白板的權限。',
  'not-found': '找不到這個白板。',
  invalid: 'Hub 拒絕了這個操作。',
  server: 'Hub 暫時無法使用。',
  network: '連不上 Hub。',
};

export function errorFor(status: number | null, detail?: string): HubError {
  const kind: HubErrorKind = status === null ? 'network' : status === 401 ? 'unauthorized' : status === 403 ? 'forbidden'
    : status === 404 ? 'not-found' : status >= 500 ? 'server' : 'invalid';
  const base = MESSAGES[kind];
  return new HubError(kind, status, kind === 'invalid' && detail ? `${base}（${detail}）` : base);
}

export interface OpResult {
  status: 200 | 409;
  snapshot: BoardSnapshot;
}

export interface LiveHandlers {
  onSnapshot: (s: BoardSnapshot) => void;
  onState: (state: 'open' | 'retrying') => void;
}

interface EventSourceLike {
  onmessage: ((e: { data: string }) => void) | null;
  onerror: (() => void) | null;
  onopen: (() => void) | null;
  close(): void;
}

export interface HubDeps {
  fetch?: typeof fetch;
  EventSource?: new (url: string) => EventSourceLike;
  newId?: () => string;
}

export const newOpId = (): string => (globalThis.crypto?.randomUUID?.() ?? `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

export function createHubClient(route: BoardRoute, deps: HubDeps = {}) {
  const base = boardBase(route);
  const doFetch = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const makeId = deps.newId ?? newOpId;
  /** Set once a response carries X-Hub-Mock: only the labelled preview server sends it. */
  let mock: string | null = null;

  async function request(path: string, init?: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(base + path, { ...init, headers: { Accept: 'application/json', ...(init?.headers ?? {}) } });
    } catch {
      throw errorFor(null);
    }
    mock = res.headers.get('x-hub-mock') ?? mock;
    return res;
  }

  async function body(res: Response): Promise<unknown> {
    try { return await res.json(); } catch { return null; }
  }

  async function getJson<T>(path: string): Promise<T> {
    const res = await request(path);
    const data = await body(res);
    if (!res.ok) throw errorFor(res.status, (data as { error?: string } | null)?.error);
    return data as T;
  }

  return {
    base,
    get mock() { return mock; },
    snapshot: () => getJson<BoardSnapshot>(''),
    /** First page also carries any commit a board arrow points at (includeLinked). */
    git: (offset = 0) => getJson<GitBoardPage>(`/git?offset=${offset}&limit=200${offset === 0 ? '&includeLinked=1' : ''}`),
    async importGit(file: File): Promise<GitBoardPage> {
      const response = await request('/git/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: file,
      });
      const data = await body(response);
      if (!response.ok) throw errorFor(response.status, (data as { error?: string } | null)?.error);
      return data as GitBoardPage;
    },
    async op(kind: string, fields: Record<string, unknown>, baseRevision: number, opId = makeId()): Promise<OpResult> {
      const res = await request('/ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opId, kind, baseRevision, ...fields }),
      });
      const data = await body(res);
      if (res.status === 409 && data && Array.isArray((data as BoardSnapshot).items)) return { status: 409, snapshot: data as BoardSnapshot };
      if (!res.ok) throw errorFor(res.status, (data as { error?: string } | null)?.error);
      return { status: 200, snapshot: data as BoardSnapshot };
    },
    /** The Hub ends each stream after ~18 s; EventSource reconnects on its own. */
    live({ onSnapshot, onState }: LiveHandlers): () => void {
      const ES = deps.EventSource ?? (globalThis as unknown as { EventSource?: HubDeps['EventSource'] }).EventSource;
      if (!ES) return () => {};
      const es = new ES(base + '/events');
      es.onopen = () => onState('open');
      es.onerror = () => onState('retrying');
      es.onmessage = (e) => {
        try {
          const s = JSON.parse(e.data) as BoardSnapshot;
          if (Array.isArray(s.items)) onSnapshot(s);
        } catch { /* a malformed frame is skipped; the next one replaces it */ }
      };
      return () => es.close();
    },
  };
}

export type HubClient = ReturnType<typeof createHubClient>;

/** The fields /ops accepts for an item. Version, replies and owner are the server's. */
export function itemFields(item: HubItem): Record<string, unknown> {
  const { version: _v, replies: _r, ownerId: _o, ...rest } = item;
  return rest;
}
