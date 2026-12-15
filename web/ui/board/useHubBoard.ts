// Server state for one board. The Hub is the source of truth for cards, notes, links and commit
// references; the browser keeps only the camera and clearly labelled drafts of ops that failed to send.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GitSnapshot } from '../types.ts';
import { toGitSnapshot } from '../git/contract.ts';
import { createHubClient, HubError, newOpId, type BoardRoute, type BoardSnapshot } from './hub.ts';
import { createTrialClient } from './trial.ts';

export interface Draft {
  opId: string;
  kind: string;
  fields: Record<string, unknown>;
  label: string;
  savedAt: string;
  // A version conflict needs a human decision. Replaying its opId will always return 409.
  conflictText?: string;
}

export type BoardPhase = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; error: HubError };

const draftKey = (base: string, viewerId: string) => `pawprint:drafts:v2:${JSON.stringify([base, viewerId])}`;
const emptyDrafts: Draft[] = [];
type ScopedDrafts = { key: string; records: Draft[] };

export function readDrafts(raw: string | null): Draft[] {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((d) => d && typeof d.opId === 'string' && typeof d.kind === 'string' && d.fields && typeof d.label === 'string') : [];
  } catch {
    return [];
  }
}

function loadDrafts(key: string): Draft[] {
  try { return readDrafts(localStorage.getItem(key)); }
  catch { return []; }
}

export function useHubBoard(route: BoardRoute) {
  const client = useMemo(() => route.localTrial ? createTrialClient() : createHubClient(route), [route]);
  const [phase, setPhase] = useState<BoardPhase>({ kind: 'loading' });
  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const [git, setGit] = useState<GitSnapshot | null>(null);
  const [live, setLive] = useState<'off' | 'open' | 'retrying'>('off');
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingWrites, setPendingWrites] = useState(0);
  const [scopedDrafts, setScopedDrafts] = useState<ScopedDrafts | null>(null);
  const viewerId = snapshot?.viewerId;
  const scope = phase.kind === 'ready' && viewerId ? draftKey(client.base, viewerId) : null;
  const drafts = scope && scopedDrafts?.key === scope ? scopedDrafts.records : emptyDrafts;
  const revision = useRef(-1);
  const lastSync = useRef<string | null | undefined>(undefined);

  const accept = useCallback((s: BoardSnapshot) => {
    // Late SSE frames must not roll the board back.
    if (s.revision < revision.current) return;
    revision.current = s.revision;
    setSnapshot(s);
  }, []);

  const loadGit = useCallback(async () => {
    try {
      setGit(toGitSnapshot(await client.git(0)));
    } catch (e) {
      setGit({ available: false, message: e instanceof HubError ? `提交紀錄讀取失敗：${e.message}` : '提交紀錄讀取失敗。', branches: [], commits: [] });
    }
  }, [client]);

  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    client.snapshot().then((s) => {
      if (cancelled) return;
      accept(s);
      setPhase({ kind: 'ready' });
      stop = client.live({
        onSnapshot: accept,
        onState: (state) => {
          setLive(state);
          // A rejected reconnect must also stop showing the previous viewer's board and drafts.
          client.snapshot().then((latest) => { if (!cancelled) accept(latest); }, (error: unknown) => {
            if (cancelled || !(error instanceof HubError) ||
                !['unauthorized', 'forbidden', 'not-found'].includes(error.kind)) return;
            stop();
            setSnapshot(null);
            setPhase({ kind: 'error', error });
          });
        },
      });
    }, (e) => { if (!cancelled) setPhase({ kind: 'error', error: e instanceof HubError ? e : new HubError('network', null, '連不上 Hub。') }); });
    return () => { cancelled = true; stop(); };
  }, [client, accept]);

  // Re-read Git whenever the Hub reports a new sync.
  useEffect(() => {
    if (!snapshot) return;
    const sync = snapshot.git?.lastSyncAt ?? null;
    if (sync === lastSync.current) return;
    lastSync.current = sync;
    if (snapshot.git) void loadGit();
    else setGit({ available: false, message: '這個白板還沒有同步 Git 歷史。', branches: [], commits: [] });
  }, [snapshot, loadGit]);

  useEffect(() => {
    setScopedDrafts(current => !scope ? null : current?.key === scope ? current :
      { key: scope, records: loadDrafts(scope) });
  }, [scope]);
  useEffect(() => {
    if (!scope || scopedDrafts?.key !== scope) return;
    try { localStorage.setItem(scope, JSON.stringify(scopedDrafts.records)); }
    catch { /* Keep this viewer's drafts in memory when browser storage is unavailable. */ }
  }, [scope, scopedDrafts]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), 3200); return () => clearTimeout(t); }, [notice]);

  const updateDrafts = useCallback((update: (current: Draft[]) => Draft[]) => {
    setScopedDrafts(current => current && current.key === scope ? { key: current.key, records: update(current.records) } : current);
  }, [scope]);

  /** Sends one op. Returns true only when the Hub applied it. */
  const send = useCallback(async (kind: string, fields: Record<string, unknown>, label: string, opId = newOpId()): Promise<boolean> => {
    setPendingWrites(n => n + 1);
    try {
      const result = await client.op(kind, fields, Math.max(0, revision.current), opId);
      accept(result.snapshot);
      if (result.status === 409) {
        const item = fields.item as { type?: string; text?: string } | undefined;
        if (kind === 'upsert' && item?.type === 'note' && typeof item.text === 'string') {
          const draft = { opId, kind, fields, label, savedAt: new Date().toISOString(), conflictText: item.text };
          updateDrafts(d => [...d.filter(x => x.opId !== opId), draft]);
        } else setNotice('別人剛改過這一項，畫面已換成 Hub 上的最新內容。');
        return false;
      }
      return true;
    } catch (e) {
      const err = e instanceof HubError ? e : new HubError('network', null, '連不上 Hub。');
      if ((err.kind === 'network' || err.kind === 'server') && scope && kind !== 'reply') {
        // Preserve an unconfirmed operation only under the viewer that issued it.
        updateDrafts((d) => [...d.filter((x) => x.opId !== opId), { opId, kind, fields, label, savedAt: new Date().toISOString() }]);
        setNotice(`${err.message}「${label}」已存成這個瀏覽器的草稿。`);
      } else if (err.kind === 'unauthorized') {
        // The session is gone: say so instead of pretending the board still works.
        setPhase({ kind: 'error', error: err });
      } else {
        setNotice(err.message);
      }
      return false;
    } finally { setPendingWrites(n => n - 1); }
  }, [client, accept, scope, updateDrafts]);

  const unsent = drafts.filter(d => d.conflictText === undefined);
  const resendDrafts = useCallback(async () => {
    for (const d of unsent) {
      // Same opId: the Hub answers a repeat with the stored result instead of applying it twice.
      if (await send(d.kind, d.fields, d.label, d.opId)) updateDrafts((all) => all.filter((x) => x.opId !== d.opId));
      else break;
    }
  }, [unsent, send, updateDrafts]);

  const loadMore = useCallback(async () => {
    if (!git?.nextOffset) return;
    try { const page = await client.git(git.nextOffset); setGit((prev) => toGitSnapshot(page, prev ?? undefined)); }
    catch (e) { setNotice(e instanceof HubError ? e.message : '更早的提交讀取失敗。'); }
  }, [client, git]);

  const importGit = useCallback(async (file: File) => {
    try {
      setGit(toGitSnapshot(await client.importGit(file)));
      setNotice('Git 快照已匯入。');
    } catch (e) {
      setNotice(e instanceof HubError ? `Git 快照無法匯入。 ${e.message}` : 'Git 快照無法匯入。');
      return;
    }
    // An import is already saved. Refresh the revision even if the SSE connection is retrying.
    try { accept(await client.snapshot()); }
    catch { /* On reconnect the server sends the updated snapshot. */ }
  }, [client, accept]);

  return {
    base: client.base, mock: client.mock, phase, snapshot, git, live, notice, setNotice, pendingWrites,
    drafts: unsent, conflict: drafts.find(d => d.conflictText !== undefined),
    dismissConflict: (id: string) => updateDrafts(all => all.filter(d => d.opId !== id)),
    send, resendDrafts, discardDrafts: () => updateDrafts(all => all.filter(d => d.conflictText !== undefined)), loadMore, importGit,
  };
}

export type HubBoard = ReturnType<typeof useHubBoard>;
