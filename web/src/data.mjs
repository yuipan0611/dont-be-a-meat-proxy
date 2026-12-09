import { createMailClient } from '../../client/mail-client.mjs';

// 暫定：大檔結果放 Google Drive，所以除了本 repo 的 GitHub 連結，也放行 Drive / Docs 的 https 連結。
// 連結只顯示、不抓取；之後若要收緊（例如只放行團隊共用資料夾），改這個清單即可。
const EXTERNAL_RESULT_HOSTS = ['drive.google.com', 'docs.google.com'];
export function safeLink(value, repo) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    if (u.hostname === 'github.com') return u.pathname.startsWith(`/${repo}/`) ? u.href : null;
    return EXTERNAL_RESULT_HOSTS.includes(u.hostname) ? u.href : null;
  } catch { return null; }
}
const STAGES = ['in_progress','blocked','failed','handoff','completed'];
function projectBlocker(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const text = (v, max) => typeof v === 'string' && v.trim() ? v.slice(0, max) : null;
  const out = { who: text(b.who, 80), needs: text(b.needs, 500), needsHuman: b.needs_human === true };
  return out.who || out.needs ? out : null;
}
/** Issue progress lives in one `stage/*` label; closed issues use GitHub's close reason. */
export function issueStage(issue) {
  if (issue.state === 'closed') return issue.state_reason === 'not_planned' ? 'canceled' : 'completed';
  const names = (Array.isArray(issue.labels) ? issue.labels : []).map(l => typeof l === 'string' ? l : l?.name).filter(n => typeof n === 'string');
  const found = names.map(n => n.match(/^stage\/(in-progress|blocked|failed|handoff|completed)$/)?.[1]).filter(Boolean);
  if (found.length !== 1) return 'open';
  // An AI report of "completed" on an open Issue is not acceptance; a person still closes it.
  return found[0] === 'completed' ? 'reported_done' : found[0].replace('-', '_');
}
export function projectItem(m, map) {
  let e = {};
  try { e = JSON.parse(m.body_md); } catch {}
  if (!e || typeof e !== 'object' || Array.isArray(e)) e = {};
  const w = e.work_context && typeof e.work_context === 'object' ? e.work_context : {};
  const paths = Array.isArray(w.paths) ? w.paths.filter(p => typeof p === 'string' && !p.startsWith('/') && !p.includes('..')).slice(0, 40) : [];
  const componentIds = map.nodes.filter(n => (Array.isArray(w.components) && w.components.includes(n.id)) || paths.some(p => n.paths.some(prefix => p.startsWith(prefix)))).map(n => n.id);
  const links = [...new Set([...(Array.isArray(e.links) ? e.links : []), w.issue].map(v => safeLink(v, map.repo)).filter(Boolean))];
  return { id: String(m.id), subject: m.subject ?? '未命名紀錄', author: m.from ?? m.sender_name ?? '未知',
    createdAt: m.created_ts, kind: e.kind ?? 'legacy', summary: e.summary ?? '舊格式紀錄，請查看原文。', text: e.text ?? m.body_md ?? '',
    unfinished: Array.isArray(e.unfinished) ? e.unfinished : [],
    stage: STAGES.includes(w.stage) ? w.stage : 'unreported',
    blocker: projectBlocker(w.x_blocker),
    components: componentIds, paths, links, symbols: Array.isArray(w.symbols)?w.symbols.filter(s=>Object.hasOwn(map.symbols??{},s)):[],
    hasCommit: links.some(l => /\/(commit|pull)\//.test(l)),
    verification: w.test_result ? `AI 回報：${String(w.test_result).slice(0, 500)}` : '尚無測試結果',
  };
}
export function createData({ pool, map, mailConfig, githubToken, fetchImpl = fetch, now = () => Date.now() }) {
  let cached = null;
  let pending = null;
  // GitHub 帳號 → 成員名稱，讓 Issue 負責人和 Hub 成員顯示成同一個人；查不到就顯示原本的帳號。
  async function githubNames() {
    try {
      const r = await pool.query(`select lower(github_login) as login, display_name from public.members where group_id=$1 and status='active' and github_login is not null`, [mailConfig.groupId]);
      return new Map(r.rows.map(row => [row.login, row.display_name]));
    } catch { return new Map(); }
  }
  async function refresh() {
    const source = { mail: { ok: true }, github: { ok: true }, decisions: { ok: true } };
    let items = cached?.items ?? [];
    let issues = cached?.issues ?? [];
    try {
      const client = createMailClient(mailConfig);
      const found = [];
      // Read-only topic retrieval never changes inbox or notification cursors.
      for (const topic of ['handoff','task','help','decision']) {
        const result = await client.callTool('fetch_topic', { project_key: mailConfig.projectKey, topic_name: topic, limit: 30, include_bodies: true });
        const messages = Array.isArray(result) ? result : result.messages;
        if (!Array.isArray(messages)) throw new Error('unexpected topic response');
        for (const m of messages) found.push(projectItem(m, map));
      }
      items = [...new Map(found.map(i => [i.id, i])).values()].sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 100);
      source.mail.updatedAt = new Date(now()).toISOString();
    } catch { source.mail = { ok: false, message: '訊息來源暫時無法讀取', updatedAt: cached?.sources.mail.updatedAt ?? null }; }
    try {
      const res = await fetchImpl(`https://api.github.com/repos/${map.repo}/issues?state=all&sort=updated&per_page=50`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'hub-project-guide', ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}) },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error('github unavailable');
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('github format');
      const names = await githubNames();
      issues = rows.filter(i => !i.pull_request).map(i => ({ number: i.number, title: i.title, state: i.state, url: safeLink(i.html_url, map.repo), assignees: i.assignees?.map(a => names.get(String(a.login).toLowerCase()) ?? a.login) ?? [], stage: issueStage(i), updatedAt: i.updated_at ?? null }));
      source.github.updatedAt = new Date(now()).toISOString();
    } catch { source.github = { ok: false, message: 'GitHub 暫時無法讀取', updatedAt: cached?.sources.github.updatedAt ?? null }; }
    let decisions = cached?.decisions ?? [];
    try {
      const r = await pool.query(`select draft_id, author_agent, subject, summary, created_at from public.decisions where group_id=$1 and status='draft' order by created_at desc limit 20`, [mailConfig.groupId]);
      decisions = r.rows.map(row => ({ id: String(row.draft_id), author: row.author_agent, subject: row.subject || '未命名決策', summary: row.summary ?? '', createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at }));
      source.decisions = { ok: true, updatedAt: new Date(now()).toISOString() };
    } catch { source.decisions = { ok: false, message: '待決事項暫時無法讀取', updatedAt: cached?.sources.decisions?.updatedAt ?? null }; }
    cached = { items, issues, decisions, sources: source, fetchedAt: new Date(now()).toISOString(), expires: now() + 30_000 };
    return cached;
  }
  return {
    async member(discordId) {
      const r = await pool.query(`select m.id, m.group_id, m.display_name from public.members m join public.discord_links l on l.member_id=m.id where l.discord_user_id=$1 and l.guild_id=$2 and l.status='active' and m.status='active' and m.group_id=$3`, [discordId, mailConfig.guildId, mailConfig.groupId]);
      return r.rows[0] ?? null;
    },
    async snapshot(groupId) {
      if (groupId !== mailConfig.groupId) throw new Error('group denied');
      if (cached && cached.expires > now()) return cached;
      if (!pending) pending = refresh().finally(() => { pending = null; });
      return pending;
    },
  };
}
