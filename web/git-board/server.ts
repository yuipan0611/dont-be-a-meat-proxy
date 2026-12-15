import { createBoardStore } from './store.ts';
import { activeItems, applyOp, fail, graphOrigin, snapshot } from './api/operations.ts';
import { gitCache, gitPage, localCache, MAX_BYTES } from './api/git-cache.ts';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const base = '/api/git-boards';

export async function jsonBody(req, limit, optional = false) {
  if (Number(req.headers['content-length']) > limit) fail(413, 'Body too large');
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) fail(413, 'Body too large');
    chunks.push(chunk);
  }
  if (!bytes && optional) return undefined;
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') fail(415, 'Expected application/json');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail(400, 'Invalid JSON'); }
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
}

function pageParam(params, name, fallback, min, max) {
  if (!params.has(name)) return fallback;
  const raw = params.get(name);
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max) fail(400, 'Invalid ' + name);
  return n;
}

function events(res, initial, subscribe, refresh, viewerId) {
  res.writeHead(200, { 'content-type':'text/event-stream', 'cache-control':'no-store', 'x-accel-buffering':'no' });
  let last = -1;
  let pending = null;
  function publish(state) {
    if (res.destroyed || res.writableEnded || state.revision <= last) return;
    if (res.writableNeedDrain) {
      if (!pending || state.revision > pending.revision) pending = state;
      return;
    }
    last = state.revision;
    res.write('id: ' + last + '\ndata: ' + JSON.stringify(snapshot(state, viewerId)) + '\n\n');
  }
  res.on('drain', () => { const next = pending; pending = null; if (next) publish(next); });
  let reading = false;
  let again = false;
  async function refreshViewer() {
    if (res.destroyed || res.writableEnded) return;
    if (reading) { again = true; return; }
    reading = true;
    try {
      do {
        again = false;
        publish(await refresh());
      } while (again && !res.destroyed && !res.writableEnded);
    } catch { res.end(); } finally { reading = false; }
  }
  const unsubscribe = subscribe(refreshViewer);
  // Other processes and permission changes may not generate a local signal.
  const poll = setInterval(refreshViewer, 1500);
  const expiry = setTimeout(() => res.end(), 18000);
  res.on('close', () => { unsubscribe(); clearInterval(poll); clearTimeout(expiry); });
  res.write('retry: 500\n');
  publish(initial);
}

export interface GitBoardOptions {
  pool?: any;
  groupId: string;
  origin: string;
  /** Local demo only: a file-backed store and fixed bearer tokens. */
  demo?: false | { filePath: string; credentials?: Map<string, any> };
  repoPath?: string;
  boardIds?: string[];
  authenticateAgent?: (token: string, request: { groupId: string; boardId: string; scope: string }) => any;
  store?: { get(boardId: string): Promise<any>; transact(boardId: string, fn: (state: any) => any): Promise<any> };
  allowOwnerUpload?: boolean;
  /** Team handlers are request-scoped. Share wakeups only, never another viewer's data. */
  changes?: Map<string, Set<() => void>>;
}

export function createGitBoard({ pool, groupId, origin, demo = false, repoPath, boardIds = ['main'], authenticateAgent, store: suppliedStore, allowOwnerUpload = false, changes = new Map() }: GitBoardOptions) {
  const site = new URL(origin);
  if (!groupId || !Array.isArray(boardIds) || boardIds.some(id => typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id))) {
    throw new Error('Invalid group or board configuration');
  }
  if (demo && (!['127.0.0.1','[::1]','localhost'].includes(site.hostname) || typeof demo !== 'object')) {
    throw new Error('Demo requires a loopback origin and an explicit file');
  }
  const boards = new Set(boardIds);
  const store = suppliedStore ?? createBoardStore({pool,groupId,demo});
  const channelKey = (boardId: string) => groupId + '/' + boardId;

  async function authorize(req, member, boardId, scope) {
    const authorization = req.headers.authorization;
    if (authorization !== undefined) {
      const token = /^Bearer ([^\s]+)$/i.exec(authorization)?.[1];
      if (!token || token.length > 4096) fail(401, 'Invalid credentials');
      member = demo ? demo.credentials?.get(token) : await authenticateAgent?.(token, {groupId, boardId, scope});
    }
    if (!member || typeof member.member_id !== 'string' || !member.member_id || typeof member.display_name !== 'string' || !member.display_name.trim()) fail(401, 'Authentication required');
    if (member.group_id !== groupId) fail(403, 'Group access denied');
    const scoped = authorization !== undefined || member.kind === 'agent';
    if ((scoped || member.boardIds !== undefined) && !(Array.isArray(member.boardIds) && member.boardIds.includes(boardId))) fail(403, 'Board access denied');
    if ((scoped || member.scopes !== undefined) && !(Array.isArray(member.scopes) && member.scopes.includes(scope))) fail(403, 'Scope denied');
    return {id: member.member_id, name: member.display_name, viaBearer: authorization !== undefined};
  }
  function broadcast(state) {
    for (const refresh of changes.get(channelKey(state.boardId)) ?? []) refresh();
  }
  return async function handle(req, res, url, member) {
    const u = url instanceof URL ? url : new URL(url ?? req.url, site);
    if (u.pathname !== base && !u.pathname.startsWith(base + '/')) return false;
    try {
      if (demo && (!loopback.has(req.socket.remoteAddress) || req.headers.host?.toLowerCase() !== site.host)) fail(403, 'Local access required');
      if ((req.headers.origin && req.headers.origin !== site.origin) || req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Origin denied');
      const match = /^\/api\/git-boards\/([\w-]{1,64})(?:\/(ops|events|git|git\/sync))?\/?$/.exec(u.pathname);
      if (!match || !boards.has(match[1])) fail(404, 'Unknown board or route');
      const [, boardId, route = 'snapshot'] = match;
      const method = route === 'ops' || route === 'git/sync' ? 'POST' : 'GET';
      if (req.method !== method) { res.setHeader('allow', method); fail(405, 'Method not allowed'); }
      const op = route === 'ops' ? await jsonBody(req, 1024 * 1024) : null;
      const scope = route === 'git/sync' ? 'git:sync' : route === 'ops' ? (op?.kind === 'reply' ? 'reply' : 'write') : 'read';
      const actor = await authorize(req, member, boardId, scope);
      if (route === 'ops') {
        let status;
        const saved = await store.transact(boardId, state => {
          status = applyOp(state, op, actor);
          return state;
        });
        broadcast(saved);
        json(res, status, snapshot(saved, actor.id));
      } else if (route === 'git/sync') {
        let body;
        if (actor.viaBearer || (allowOwnerUpload && member.role === 'owner')) {
          body = await jsonBody(req, MAX_BYTES, true);
        } else {
          // A member session may only request a refresh from the configured repository.
          for await (const chunk of req.iterator({destroyOnReturn:false})) {
            if (chunk.length) fail(403, 'Git snapshot upload requires a git:sync bearer');
          }
        }
        const cache = body === undefined ? await localCache(repoPath) : gitCache(body);
        const saved = await store.transact(boardId, state => {
          if (state.gitCache?.commits.length || cache.commits.length) state.graphOrigin ??= graphOrigin(state);
          state.git = { remote: cache.remote, total: cache.total, lastSyncAt: cache.lastSyncAt };
          state.gitCache = cache;
          state.revision++;
          return state;
        });
        broadcast(saved);
        json(res, 200, gitPage(cache, 0, 200));
      } else {
        const state = await store.get(boardId);
        if (route === 'git') json(res, 200, gitPage(state.gitCache,
          pageParam(u.searchParams, 'offset', 0, 0, Number.MAX_SAFE_INTEGER),
          pageParam(u.searchParams, 'limit', 200, 1, 200),
          u.searchParams.get('includeLinked') === '1' ? activeItems(state) : undefined));
        else if (route === 'events') events(res, state, refresh => {
          const key = channelKey(boardId);
          const channel = changes.get(key) ?? new Set();
          changes.set(key, channel);
          channel.add(refresh);
          return () => { channel.delete(refresh); if (!channel.size) changes.delete(key); };
        }, () => store.get(boardId), actor.id);
        else json(res, 200, snapshot(state, actor.id));
      }
    } catch (err) {
      const status = Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'Board service failed' : err.message });
      else res.end();
    }
    return true;
  };
}
