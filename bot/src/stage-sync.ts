// stage-sync.ts — keeps each GitHub Issue's `stage/*` label in step with the agents' Mail reports.
//
// Agents report progress in Mail (`work_context.issue` + `work_context.stage`). The Issue label is the
// current state the dashboard shows; Mail is the history. Each tick reads the recent topic messages,
// takes the newest report per Issue (highest Mail id) and makes that Issue carry exactly one matching
// `stage/*` label. Agents never need GitHub write access.
//
// Rules:
// - Only Issues in the configured repo are touched; other URLs are ignored.
// - Closed Issues are never relabelled. `completed` adds `stage/completed` but never closes the Issue:
//   an AI report of "done" is not acceptance, a person closes it.
// - A person who edits the label by hand is overwritten by the next newer report; to change a state,
//   send a report (or a Discord command), not a label edit.
// - Applied Mail ids are a per-Issue high-water mark. With `marks` (the database) it survives restarts,
//   so an older report left in a quieter topic can never roll a label back after the newer one has
//   dropped out of its topic's window. Without `marks` it lives in memory only (tests).

import { noopLog } from './types.ts';

export const STAGE_LABELS = {
  in_progress: 'stage/in-progress',
  blocked: 'stage/blocked',
  failed: 'stage/failed',
  handoff: 'stage/handoff',
  completed: 'stage/completed',
};
const TOPICS = ['handoff', 'task', 'help', 'decision'];

/** Newest stage report per Issue number from raw Mail topic messages. */
export function latestStageByIssue(messages, repo) {
  const issueRe = new RegExp(`^https://github\\.com/${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/issues/(\\d+)(?:[/?#].*)?$`, 'i'); // GitHub owner/repo names are case-insensitive
  const latest = new Map();
  for (const m of messages) {
    let env;
    try { env = JSON.parse(m.body_md); } catch { continue; }
    const w = env && typeof env === 'object' && !Array.isArray(env) ? env.work_context : null;
    if (!w || typeof w !== 'object' || !Object.hasOwn(STAGE_LABELS, w.stage) || typeof w.issue !== 'string') continue;
    const n = w.issue.match(issueRe)?.[1];
    const id = Number(m.id);
    if (!n || !Number.isSafeInteger(id)) continue;
    const prev = latest.get(Number(n));
    if (!prev || id > prev.mailId) latest.set(Number(n), { mailId: id, stage: w.stage });
  }
  return latest;
}

export interface StageMarks {
  stageMarks(repo: string): Promise<Map<number, number>>;
  setStageMark(repo: string, issueNumber: number, mailId: number): Promise<void>;
}

export function createStageSync({ mail, github, repo, projectKey, limit = 30, marks = null as StageMarks | null, log = noopLog }) {
  let applied: Map<number, number> | null = marks ? null : new Map(); // issue number -> mail id already synced
  async function tick() {
    // Read the persisted marks once; afterwards this process keeps them current itself.
    if (!applied) applied = await marks!.stageMarks(repo);
    const messages: any[] = [];
    for (const topic of TOPICS) {
      const r = await mail.callTool('fetch_topic', { project_key: projectKey, topic_name: topic, limit, include_bodies: true });
      const list = Array.isArray(r) ? r : r?.messages;
      if (!Array.isArray(list)) throw new Error('unexpected topic response');
      messages.push(...list);
    }
    let changed = 0;
    for (const [number, { mailId, stage }] of latestStageByIssue(messages, repo)) {
      // High-water mark: a report can drop out of one topic's window while an older one stays in a
      // quieter topic, so never apply anything at or below what was already applied.
      if (applied.has(number) && mailId <= applied.get(number)!) continue;
      try {
        const r = await github.setStageLabel({ repo, number, label: STAGE_LABELS[stage], allLabels: Object.values(STAGE_LABELS) });
        if (marks) await marks.setStageMark(repo, number, mailId);
        applied.set(number, mailId);
        if (r.changed) { changed += 1; log({ ev: 'stage.sync', issue: number, mail: mailId, stage }); }
      } catch (e) {
        log({ ev: 'stage.sync_error', issue: number, error: e.code ?? e.message });
      }
    }
    return { stageChanged: changed };
  }
  return { tick };
}
