import { createMailClient, detectSecrets, isWorkReference, isWorkStage, MAX_WORK_REFERENCES } from '../../client/mail-client.mjs';

const chatSession = /^web-chat:([0-9a-f]{64})$/;
const receiptInterval = 8000;
const directAcknowledged = ({ kind, acknowledged }) => kind === 'to' && acknowledged === true;

export function safeLink(value, repo) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname === 'github.com' &&
      u.pathname.startsWith(`/${repo}/`) ? u.href : null;
  } catch { return null; }
}

function readWorkReferences(values) {
  return Array.isArray(values)
    ? values.filter(value => isWorkReference(value) && !detectSecrets(value).length).slice(0, MAX_WORK_REFERENCES)
    : [];
}

const toRepoPath = value => value.replaceAll('\\', '/');

export function projectItem(m, map) {
  let e;
  try { e = JSON.parse(m.body_md); } catch {}
  const envelope = e && typeof e === 'object' && !Array.isArray(e);
  if (!envelope) e = {};
  const safe = (value, fallback) => typeof value === 'string' && !detectSecrets(value).length ? value : fallback;
  const w = e.work_context && typeof e.work_context === 'object' ? e.work_context : {};
  const testResult = safe(w.test_result, '').slice(0, 500);
  const paths = readWorkReferences(w.paths).map(toRepoPath);
  const components = new Set(readWorkReferences(w.components));
  const componentIds = (map.nodes ?? [])
    .filter(node => components.has(node.id) || paths.some(path => node.paths.some(prefix => path.startsWith(prefix))))
    .map(node => node.id);
  const unmatchedComponents = [...components].filter(id => !componentIds.includes(id));
  const symbols = readWorkReferences(w.symbols).map(toRepoPath).filter(id => Object.hasOwn(map.symbols ?? {}, id));
  const links = [...new Set([...(Array.isArray(e.links) ? e.links : []), w.issue].map(v => safeLink(v, map.repo)).filter(Boolean))];
  return { id: String(m.id), subject: safe(m.subject, '未命名紀錄'), author: m.from ?? m.sender_name ?? '未知',
    createdAt: m.created_ts, threadId: m.thread_id, kind: e.kind ?? 'legacy',
    summary: safe(e.summary, '請查看原文。'), text: safe(envelope ? e.text ?? e.summary : m.body_md, '原文已隱藏。'),
    chatSender: typeof e.source_session === 'string' ? chatSession.exec(e.source_session)?.[1] ?? null : null,
    unfinished: Array.isArray(e.unfinished) ? e.unfinished : [],
    stage: isWorkStage(w.stage) ? w.stage : 'unreported',
    components: componentIds, unmatchedComponents, paths, links, symbols,
    hasCommit: links.some(l => /\/(commit|pull)\//.test(l)),
    verification: testResult.trim() ? `AI 回報：${testResult}` : '尚無測試結果',
  };
}
export function createData({ map, mailConfig, githubToken, fetchImpl = fetch, now = () => Date.now() }: {
  map: any, mailConfig: any, githubToken?: string, fetchImpl?: typeof fetch, now?: () => number,
}) {
  let cached = null;
  let pending = null;
  let mailCache = null;
  let mailPending = null;
  let chatCache;
  const receiptCache = new Map();
  const activeReceipts = new Set();
  const idleReceiptClients = [];
  const mailClient = () => createMailClient({ ...mailConfig, timeoutMs: 3500 });
  const assertGroup = groupId => {
    if (groupId !== mailConfig.groupId) throw new Error('group denied');
  };

  function chatSearch() {
    if (!chatCache || now() >= chatCache.expires) {
      chatCache = { expires: now() + 5000, pages: new Map() };
    }
    const { pages } = chatCache;
    return async ({ cursor, threadId, sender }: { cursor?: string; threadId?: string; sender?: string } = {}) => {
      const key = JSON.stringify([cursor, threadId, sender]);
      if (!pages.has(key)) {
        // Mail requires a query filter even when browsing the whole project.
        const args = { project_key: mailConfig.projectKey, query: sender ? `from:${sender}` : 'after:1970-01-01',
          ranking: 'recent', include_body_md: true, limit: threadId ? 1 : 100,
          ...(cursor ? { cursor } : {}), ...(threadId ? { thread_id: threadId } : {}) };
        pages.set(key, mailClient().callTool('search_messages', args).then(({ result, next_cursor }) => {
          if (!Array.isArray(result)) throw new Error('unexpected Mail search response');
          return { items: result.map(message => ({ ...projectItem(message, map),
            topic: message.topic, to: Array.isArray(message.to) ? message.to : [] })), next: next_cursor };
        }));
      }
      return pages.get(key);
    };
  }

  async function refreshReceipt(id, previous) {
    while (activeReceipts.size >= 6) await Promise.race(activeReceipts);
    const client = idleReceiptClients.pop() ?? mailClient();
    const request = client.callTool('get_message_delivery_receipt', {
      project_key: mailConfig.projectKey, message_id: Number(id),
    }).catch(() => null);
    activeReceipts.add(request);
    const result = await request;
    activeReceipts.delete(request);
    if (String(result?.message_id) !== id || !Array.isArray(result.recipients)) return previous;
    idleReceiptClients.push(client);

    const first = previous ?? result;
    const recipients = first.recipients.map(({ recipient, kind, persisted, acknowledged, acknowledged_at }) => {
      const current = result.recipients.find(row => row.recipient === recipient && row.kind === kind);
      return { recipient, kind, persisted: persisted === true || current?.persisted === true,
        acknowledged: acknowledged === true || current?.acknowledged === true,
        acknowledged_at: acknowledged_at ?? current?.acknowledged_at ?? null };
    });
    return { persisted: first.persisted === true || result.persisted === true,
      persisted_at: first.persisted_at ?? result.persisted_at ?? null, recipients };
  }

  async function receipt(id) {
    let entry = receiptCache.get(id);
    if (!entry) {
      entry = { value: null, checkAfter: 0, pending: null };
      receiptCache.set(id, entry);
    }
    if (entry.pending) return entry.pending;
    if (entry.value?.recipients.some(directAcknowledged) || now() < entry.checkAfter) return entry.value;
    entry.pending = refreshReceipt(id, entry.value).then(value => {
      entry.value = value;
      return value;
    }).finally(() => {
      entry.checkAfter = now() + receiptInterval;
      entry.pending = null;
    });
    return entry.pending;
  }

  async function refreshMail() {
    let items = mailCache?.items ?? [];
    const source = { ok: true, updatedAt: new Date(now()).toISOString() };
    try {
      const client = createMailClient({ ...mailConfig, fetch: mailConfig.fetch, timeoutMs: 3500 });
      const found = [];
      for (const topic of ['handoff','task','help','decision']) {
        const result = await client.callTool('fetch_topic', { project_key: mailConfig.projectKey, topic_name: topic, limit: 30, include_bodies: true });
        const messages = Array.isArray(result) ? result : result.messages;
        if (!Array.isArray(messages)) throw new Error('unexpected topic response');
        for (const message of messages) found.push(projectItem(message, map));
      }
      items = [...new Map(found.map(i => [i.id, i])).values()].sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    } catch {
      Object.assign(source, { ok: false, message: '訊息來源暫時無法讀取', updatedAt: mailCache?.sources.mail.updatedAt ?? null });
    }
    mailCache = { items, sources: { mail: source }, expires: now() + (source.ok ? 15_000 : 5_000) };
    return mailCache;
  }
  async function projectSnapshot(groupId) {
    if (groupId !== mailConfig.groupId) throw new Error('group denied');
    if (mailCache && mailCache.expires > now()) return mailCache;
    if (!mailPending) mailPending = refreshMail().finally(() => { mailPending = null; });
    return mailPending;
  }
  async function refresh() {
    const source: { mail: any; github: { ok: boolean; message?: string; updatedAt?: string | null } } = { mail: { ok: true }, github: { ok: true } };
    const mail = await projectSnapshot(mailConfig.groupId);
    const items = mail.items.slice(0, 100);
    source.mail = mail.sources.mail;
    let issues = cached?.issues ?? [];
    try {
      const res = await fetchImpl(`https://api.github.com/repos/${map.repo}/issues?state=all&sort=updated&per_page=50`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'hub-project-guide', ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}) },
        signal: AbortSignal.timeout(8000), redirect: 'error',
      });
      if (!res.ok) throw new Error('github unavailable');
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('github format');
      issues = rows.filter(i => !i.pull_request).map(i => ({ number: i.number, title: i.title, state: i.state, url: safeLink(i.html_url, map.repo), assignees: i.assignees?.map(a => a.login) ?? [] }));
      source.github.updatedAt = new Date(now()).toISOString();
    } catch { source.github = { ok: false, message: 'GitHub 暫時無法讀取', updatedAt: cached?.sources.github.updatedAt ?? null }; }
    cached = { items, issues, sources: source, fetchedAt: new Date(now()).toISOString(), expires: now() + 30_000 };
    return cached;
  }
  return {
    projectSnapshot,
    async *chatPages(groupId) {
      assertGroup(groupId);
      const search = chatSearch();
      let cursor;
      do {
        const { items, next } = await search({ cursor });
        if (next && next === cursor) throw new Error('Mail search cursor did not advance');
        yield items;
        cursor = next;
      } while (cursor);
    },
    async chatRoot(groupId, threadId, sender) {
      assertGroup(groupId);
      const { items } = await chatSearch()({ threadId, sender });
      return items[0];
    },
    invalidateChat() { chatCache = undefined; },
    async receipts(ids: unknown[]) {
      const valid = [...new Set(ids.map(String))].filter(id => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)));
      const values = await Promise.all(valid.map(receipt));
      return new Map(valid.map((id, index) => [id, values[index]]));
    },
    async item(groupId, id) {
      if (groupId !== mailConfig.groupId) throw new Error('group denied');
      const client = createMailClient({ ...mailConfig, timeoutMs: 3500 });
      try {
        const { message } = await client.readMessage(id);
        if (String(message.id) !== String(id) || !['handoff', 'task', 'decision', 'help'].includes(message.topic)) return null;
        return projectItem(message, map);
      } catch (error) {
        if (error.reason === 'rpc_error') return null;
        throw error;
      }
    },
    async snapshot(groupId) {
      if (groupId !== mailConfig.groupId) throw new Error('group denied');
      if (cached && cached.expires > now()) return cached;
      if (!pending) pending = refresh().finally(() => { pending = null; });
      return pending;
    },
  };
}
