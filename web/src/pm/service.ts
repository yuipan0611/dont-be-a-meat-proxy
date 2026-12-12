import { AccountError } from '../auth/store.ts';
import { safeLink } from '../data.ts';
import { detectSecrets, validateItem } from '../../../client/mail-client.mts';
import { canDecide, decisionLabels, decisionStatuses } from '../../../project-management/decision-action.ts';
import { DecisionError } from '../../../project-management/decision-store.ts';
import { notificationKey } from '../../../project-management/deliver.ts';
import { createTaskIssue, taskStatuses, taskTitle } from '../../../project-management/task.ts';
import { platformActor } from './store.ts';

export const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const mailId = /^[1-9][0-9]{0,15}$/;
const validId = id => mailId.test(id) && Number.isSafeInteger(Number(id));
const issueUnavailable = '尚未設定此專案的 GitHub Issue 寫入憑證。';
const invalid = message => new AccountError(400, message);
const bounded = (value, max) => [...value].length <= max && !value.includes('\0');
const handoff = item => item.kind === 'handoff';

function requireOperation(form) {
  const id = form.get('operation') ?? '';
  if (!uuid.test(id)) throw invalid('操作編號無效，請重新載入頁面。');
  return id;
}

function decisionView(draft) {
  const { draft_mail_id, subject, summary, text, author_agent, status,
    confirmed_at, confirmed_by_name, mail_message_id, created_at, mail_action } = draft;
  return { draft_mail_id, subject, summary, text, author_agent, status, confirmed_at,
    confirmed_by_name, mail_message_id, created_at,
    pendingStatus: status === 'draft' ? mail_action?.status ?? null : null };
}

export function createProjectManagement({ groupId, map, store, data, decisions, writer, github, assistant,
  policy = 's1', issueEnabled = false, now = Date.now }: {
  // Tests pass only the dependencies the call under test uses.
  groupId: string, map: any, store?: any, data?: any, decisions?: any, writer?: any, github?: any, assistant?: any,
  policy?: string, issueEnabled?: boolean, now?: () => number,
}) {
  const mayDecide = member => canDecide(member, policy);
  const activity = () => (data.projectSnapshot ?? data.snapshot)(groupId);
  let lastItems;
  let syncing;

  async function importMail() {
    const { items } = await activity();
    if (items === lastItems) return;
    for (const i of items) {
      if (!validId(i.id) || !Number.isFinite(Date.parse(i.createdAt))) continue;
      if (i.kind === 'decision' && /^[A-Za-z]+$/.test(i.author)) await store.importDecision(i);
      if (i.kind === 'task' && !i.threadId?.startsWith('pm-task-')) {
        await store.importTask({ ...i, issueUrl: i.links?.find(url => /\/issues\/\d+$/.test(new URL(url).pathname)) ?? null });
      }
    }
    lastItems = items;
  }

  async function listTasks(member, query = new URLSearchParams()) {
    const status = query.get('status') || null;
    const assignee = query.get('assignee') || null;
    if ((status && !taskStatuses.includes(status)) || (assignee && !uuid.test(assignee))) {
      throw invalid('篩選條件無效。');
    }
    const [tasks, members, pending] = await Promise.all([
      store.tasks({ status, assignee }), store.members(), store.pendingTasks(member),
    ]);
    return { tasks, members, pending, status, assignee, issueEnabled, issueReason: issueEnabled ? null : issueUnavailable };
  }

  async function send(pending) {
    const { title, body, assigneeName, status, to } = pending.change;
    const issue = pending.issue_url;
    const item = {
      clientEventId: pending.id, threadId: 'pm-task-' + pending.task_id,
      kind: 'task', intent: 'action', subject: title, summary: title,
      to, sourceSession: 'web-project-management', links: issue ? [issue] : [],
      text: [title, `狀態：${status}`, `負責：${assigneeName ?? '未指派'}`, issue, body].filter(Boolean).join('\n'),
    };
    try { return await writer.sendItem(item); }
    catch { throw new AccountError(503, 'Mail 尚未確認保存。請保留此頁並重試原本的操作。'); }
  }

  async function complete(member, pending) {
    const operation = pending.id;
    if (pending.issue_state === 'creating') {
      throw new AccountError(409, 'GitHub Issue 建立結果待查。請保留此頁並聯絡組長核對。');
    }
    if (pending.issue_state === 'pending') {
      if (!issueEnabled) throw new AccountError(409, issueUnavailable);
      await store.claimIssue(operation, member);
      let issue;
      try {
        const { title, body } = pending.change;
        issue = await createTaskIssue(github, { repo: map.repo, title, body });
      } catch (error) {
        if (error.details?.status >= 400 && error.details.status < 500 && error.details.status !== 408) {
          await store.settleIssue(operation, member, null);
          throw new AccountError(502, 'GitHub 拒絕建立 Issue。請組長核對憑證與專案權限後重試。');
        }
        throw new AccountError(502, 'GitHub Issue 建立結果待查。請保留此頁並聯絡組長核對。');
      }
      const url = safeLink(issue.url, map.repo);
      if (!url || !/\/issues\/\d+$/.test(new URL(url).pathname)) {
        throw new AccountError(502, 'GitHub 回傳的 Issue 尚未核實。請聯絡組長核對。');
      }
      await store.settleIssue(operation, member, url);
    }
    return store.completeTask(member, operation, send);
  }

  async function notifications(member, snapshot) {
    const [drafts, tasks] = await Promise.all([
      mayDecide(member) ? decisions.listDecisions(groupId, { status: 'draft' }) : [],
      store.tasks({ assignee: member.member_id }),
    ]);
    const notice = (type, id, subject, createdAt, href) =>
      ({ key: notificationKey(type, id), type, mailId: String(id), subject, createdAt, href });
    const candidates = [
      ...snapshot.items.filter(handoff).map(i => notice('handoff', i.id, i.subject, i.createdAt, '/items/' + i.id)),
      ...drafts.map(d => notice('decision', d.draft_mail_id, d.subject, d.created_at, '/decisions#decision-' + d.draft_mail_id)),
      ...tasks.filter(t => t.assignment_mail_id).map(t => notice('task', t.assignment_mail_id, t.title, t.assignment_at, '/tasks#task-' + t.id)),
    ];
    const read = await store.readNotifications(member, candidates.map(n => n.key));
    return candidates.filter(n => !read.has(n.key)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  return {
    async syncMail() {
      if (!syncing) syncing = importMail().finally(() => { syncing = null; });
      return syncing;
    },

    async dashboard(member) {
      const snapshot = await activity();
      const [list, drafts, inbox, mine, taskActivity, ownAgents] = await Promise.all([
        store.tasks({ status: 'doing' }), mayDecide(member) ? decisions.listDecisions(groupId, { status: 'draft' }) : [],
        notifications(member, snapshot), store.tasks({ assignee: member.member_id }),
        store.recentTaskActivity(member), store.draftRecipients(member.member_id),
      ]);
      const recentMail = snapshot.items.filter(i => !ownAgents.includes(i.author) && !i.threadId?.startsWith('pm-task-'));
      const recent = [...taskActivity, ...recentMail.map(activityView)]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 6);
      return {
        project: map.project ?? map.name, description: map.description,
        mine: mine.filter(t => t.status !== 'done').slice(0, 6),
        handoffs: snapshot.items.filter(handoff).slice(0, 5).map(activityView),
        decisions: drafts.slice(0, 6).map(decisionView), inProgress: list.slice(0, 6),
        recent,
        unread: inbox.length, mailAvailable: snapshot.sources?.mail?.ok !== false,
      };
    },

    listTasks,
    async createTask(member, form) {
      const operation = requireOperation(form);
      const title = taskTitle(form.get('title'));
      const body = form.get('body')?.trim() ?? '';
      const assignee = form.get('assignee') || null;
      const github = form.get('github') === '1';
      if (!title || !bounded(title, 120) || !bounded(body, 3000) || (assignee && !uuid.test(assignee))) {
        throw invalid('請確認標題最多 120 字、內容最多 3,000 字，且指派有效。');
      }
      if (github && !issueEnabled) throw new AccountError(409, issueUnavailable);
      validateText({ kind: 'task', title, body, operation });
      return complete(member, await store.stageTask(member, operation, operation,
        { create: true, title, body, assignee, github }, writer?.agentName));
    },

    async changeTask(member, id, form) {
      const operation = requireOperation(form);
      const input: Record<string, any> = {};
      const status = form.get('status');
      if (status) {
        if (!taskStatuses.includes(status)) throw invalid('狀態無效。');
        input.status = status;
      }
      if (form.has('assignee')) {
        input.assignee = form.get('assignee') || null;
        if (input.assignee && !uuid.test(input.assignee)) throw invalid('指派對象無效。');
      }
      if (form.get('claim') === '1') input.claim = true;
      if (!Object.keys(input).length || (input.claim && Object.hasOwn(input, 'assignee'))) throw invalid('請選擇有效的任務操作。');
      if (form.has('expectedMail')) {
        const expected = form.get('expectedMail');
        if (!validId(expected)) throw invalid('任務版本無效，請重新載入頁面。');
        input.expectedMail = expected;
      }
      return complete(member, await store.stageTask(member, id, operation, input, writer?.agentName));
    },

    async retryTask(member, form) {
      return complete(member, await store.operation(member, requireOperation(form)));
    },

    async listDecisions(member) {
      return { decisions: (await decisions.listDecisions(groupId)).map(decisionView), canDecide: mayDecide(member) };
    },

    async createDecision(member, form) {
      const operation = requireOperation(form);
      const title = taskTitle(form.get('title'));
      const body = form.get('body')?.trim() ?? '';
      if (!title || !body || !bounded(title, 120) || !bounded(body, 3000)) throw invalid('請填寫標題與決策內容。');
      validateText({ kind: 'decision', title, body, operation });
      let to = await store.draftRecipients(member.member_id);
      if (!to.length) to = await store.draftRecipients(null);
      if (!to.length && writer?.agentName) to.push(writer.agentName);
      try {
        const receipt = await writer.sendItem({ kind: 'decision', intent: 'question', subject: title,
          summary: title, text: body, to, clientEventId: operation, sourceSession: 'web-project-management' });
        if (!Number.isSafeInteger(receipt?.messageId) || receipt.messageId < 1) throw new Error('Unconfirmed');
        await store.importDecision({ id: receipt.messageId, author: writer.agentName, subject: title, summary: title,
          text: body, createdAt: receipt.createdTs ?? new Date(now()).toISOString() }, { member, operation });
        return decisionView(await decisions.getDecisionByMailId(receipt.messageId));
      } catch { throw new AccountError(503, 'Mail 尚未確認草稿已保存。請保留此頁並重試。'); }
    },

    async decide(member, id, form) {
      if (!mayDecide(member)) throw new AccountError(403, '沒有確認決策的權限。');
      if (!validId(id)) throw invalid('Mail ID 無效。');
      const status = form.get('status');
      if (!decisionStatuses.includes(status)) throw invalid('請選擇確認、拒絕或撤回。');
      try {
        const result = await decisions.deliverDecision({
          draftMailId: Number(id), status, memberId: member.member_id, memberName: member.display_name,
          discordUserId: member.provider === 'discord' ? member.subject : null, actorId: platformActor(member),
          now: new Date(now()).toISOString(),
        }, action => writer.sendDecision(action.message));
        if (result.already && result.decision.status !== status) throw new DecisionError(409, '這筆草稿已處理。');
        return decisionView(result.decision);
      } catch (error) {
        if (error instanceof DecisionError) throw new AccountError(error.status,
          error.status === 404 ? '找不到決策草稿。' : error.status === 403 ? '沒有確認決策的權限。' : '請重試原本的決策操作。');
        throw new AccountError(503, '決策仍是草稿。Mail 寫回尚未確認，請重試原本的操作。');
      }
    },

    async ask(member, form) {
      const question = form.get('question')?.trim() ?? '';
      if (!question || !bounded(question, 2000)) throw invalid('請輸入 1 至 2,000 字的問題。');
      if (detectSecrets(question).length || /\/invite\/[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/.test(question)) {
        throw invalid('請先移除密鑰、權杖或邀請連結。');
      }
      const result = await assistant.answer({ groupId, question });
      await store.auditAssistant(member, result);
      return result;
    },

    async notifications(member) { return notifications(member, await activity()); },

    async markRead(member, form) {
      const key = form.get('key');
      if (!/^(handoff|decision|task):[1-9][0-9]{0,15}$/.test(key ?? '')) throw invalid('通知編號無效。');
      const snapshot = await activity();
      if ((await notifications(member, snapshot)).some(n => n.key === key)) await store.markRead(member, key);
      return { ok: true };
    },

    notificationPreference: member => store.notificationPreference(member),

    async setDiscord(member, form) {
      const value = form.get('enabled');
      if (!['0', '1'].includes(value)) throw invalid('設定值無效。');
      const enabled = value === '1';
      if (enabled && !(await store.notificationPreference(member)).linked) {
        throw new AccountError(409, '請先在帳號設定綁定 Discord。');
      }
      await store.setDiscordPreference(member, enabled);
      return { enabled };
    },
  };
}

function activityView({ id, subject, author, createdAt, kind }) {
  return { id, subject, author, createdAt, kind };
}

function validateText({ kind, title, body, operation }) {
  try {
    validateItem({ kind, to: ['Validation'], clientEventId: operation, sourceSession: 'web-project-management',
      subject: title, summary: title, text: body ? title + '\n' + body : title });
  } catch {
    throw invalid('內容無法寄送。請移除密鑰、權杖等資料後重試。');
  }
}

export function projectAssistantStore({ groupId, data, decisions }) {
  async function sources(id) {
    if (id !== groupId) return [];
    const [snapshot, rows] = await Promise.all([
      (data.projectSnapshot ?? data.snapshot)(groupId), decisions.listDecisions(groupId),
    ]);
    const indexed = new Map<string, any>(rows.map(d => [String(d.draft_mail_id), d]));
    const entries = snapshot.items.filter(i => handoff(i) || i.kind === 'decision').map(i => ({
      mail_id: Number(i.id), mail_created_at: i.createdAt, sender: i.author, subject: i.subject, summary: i.summary,
      label: handoff(i) ? '交接' : '決策', decision_status: handoff(i) ? null : decisionLabels[indexed.get(i.id)?.status ?? 'draft'],
    }));
    const seen = new Set(entries.map(i => i.mail_id));
    for (const row of rows) if (!seen.has(row.draft_mail_id)) entries.push({
      mail_id: row.draft_mail_id, mail_created_at: row.created_at, sender: row.author_agent,
      subject: row.subject, summary: row.summary, label: '決策', decision_status: decisionLabels[row.status],
    });
    return entries.sort((a, b) => Date.parse(b.mail_created_at) - Date.parse(a.mail_created_at));
  }
  return {
    recentItems: async (id, limit) => (await sources(id)).slice(0, limit),
    itemBelongsToGroup: async (id, item) => (await sources(id)).some(i => i.mail_id === item),
  };
}
