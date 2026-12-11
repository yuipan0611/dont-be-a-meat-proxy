// task.ts — Task creation service with two-step confirmation (SR-TASK-01~05, §4.5 #10, TC-19).
//
// Rules:
// 1. GitHub Issue is the single source of truth. The Issue must be created first to get its number;
//    only then is the task considered created.
// 2. Hub's task item MUST include the Issue URL in links and text.
// 3. Title is required: trimmed title empty -> E-TITLE ("標題必填"), no Issue created.
// 4. GitHub failure -> E-GITHUB with reason reported; no Hub item saved, no success reported.
// 5. Two-step confirmation: /task shows "將建立：標題／repo" with confirm/cancel buttons.
//    Only the initiator can click; others get an ephemeral refusal.
//    Cancel -> cancelled without side effects.

import { randomUUID } from 'node:crypto';

export const taskTitle = title => String(title ?? '').trim();
export const createTaskIssue = (github, { repo, title, body }) => github.createIssue({
  repo, title: taskTitle(title), body,
});
export const taskStatuses = ['todo', 'doing', 'blocked', 'done'];

export const TASK_CONFIRM_PREFIX = 'task_confirm:';
export const TASK_CANCEL_PREFIX = 'task_cancel:';
const CONFIRM_TTL_MS = 5 * 60_000;
const expiredConfirmation = () => ({ ok: false, privateReply: true, message: '此任務確認已過期或不存在。' });

export function renderTaskPrompt({ title, repo, body }) {
  const lines = [
    '將建立任務：',
    `- 標題：${title}`,
    `- Repo：${repo}`,
  ];
  if (body) lines.push(`- 內容：${body}`);
  return lines.join('\n');
}

export function createTaskComponents(actionId) {
  return [
    {
      type: 1, // ActionRow
      components: [
        {
          type: 2, // Button
          style: 3, // Success
          custom_id: `${TASK_CONFIRM_PREFIX}${actionId}`,
          label: '確認建立',
        },
        {
          type: 2, // Button
          style: 2, // Secondary
          custom_id: `${TASK_CANCEL_PREFIX}${actionId}`,
          label: '取消',
        },
      ],
    },
  ];
}

export function createTaskService({
  store,
  github,
  mailClient,
  defaultRepo = 'yuipan0611/dont-be-a-meat-proxy',
  log = (_event) => {},
  now = Date.now,
}) {
  const pending = new Map();

  function stageTask({ member, creatorDiscordId, guildId, title, repo, body, assignee }) {
    const trimmedTitle = taskTitle(title);
    if (!trimmedTitle) {
      return { ok: false, error: 'E-TITLE', message: '標題必填' };
    }
    const targetRepo = String(repo ?? '').trim() || defaultRepo;
    const actionId = randomUUID();
    const createdAt = now();
    for (const [id, task] of pending) {
      if (task.expiresAt <= createdAt) pending.delete(id);
    }
    const task = {
      actionId,
      member,
      creatorDiscordId: String(creatorDiscordId),
      guildId: String(guildId ?? ''),
      title: trimmedTitle,
      repo: targetRepo,
      body: body ? String(body).trim() : '',
      assignee: assignee ? String(assignee).trim() : null,
      createdAt,
      expiresAt: createdAt + CONFIRM_TTL_MS,
    };
    pending.set(actionId, task);

    return {
      ok: true,
      actionId,
      title: trimmedTitle,
      repo: targetRepo,
      body: task.body,
      assignee: task.assignee,
    };
  }

  async function cancelTask({ actionId, userId }) {
    const task = pending.get(actionId);
    if (!task) {
      return { ok: false, message: '此任務確認已過期或不存在。' };
    }
    if (task.creatorDiscordId !== String(userId)) {
      return { ok: false, forbidden: true, message: '只有發起人能取消此任務。' };
    }
    pending.delete(actionId);
    return { ok: true, message: '已取消建立任務。' };
  }

  async function confirmTask({ actionId, userId, guildId }) {
    const task = pending.get(actionId);
    if (!task) return expiredConfirmation();
    if (task.creatorDiscordId !== String(userId)) {
      return { ok: false, forbidden: true, message: '只有發起人能確認此任務。' };
    }
    if (!guildId || task.guildId !== String(guildId)) {
      return { ok: false, privateReply: true, message: '請在發起此任務的 Discord 伺服器內確認。' };
    }
    // Claim before the membership query so concurrent clicks cannot reach GitHub twice.
    pending.delete(actionId);
    if (now() >= task.expiresAt) return expiredConfirmation();

    let member;
    try {
      member = await store.findMemberByDiscord(task.guildId, task.creatorDiscordId);
    } catch {
      log({ ev: 'task.membership.error', code: 'MEMBERSHIP_UNAVAILABLE' });
      return { ok: false, privateReply: true, message: '目前無法確認成員資格，請稍後重新執行 /task。' };
    }
    if (now() >= task.expiresAt) return expiredConfirmation();
    if (!member || member.memberId !== task.member.memberId || member.groupId !== task.member.groupId) {
      return { ok: false, privateReply: true, message: '此操作需要有效的專案成員資格。' };
    }

    // 1. Call GitHub to create Issue (Single Source of Truth)
    let issue;
    try {
      issue = await createTaskIssue(github, {
        repo: task.repo,
        title: task.title,
        body: task.body || `由 Discord 使用者 <@${userId}> 建立`,
      });
    } catch (e) {
      log({ ev: 'task.github.error', code: e.code ?? 'E-GITHUB' });
      return {
        ok: false,
        error: e.code || 'E-GITHUB',
        message: `建立失敗（E-GITHUB）：${e.message || 'GitHub 建立失敗'}`,
      };
    }

    // 2. Hub sync: save item into Hub (Agent Mail) with kind: 'task' and issue URL in links
    let mailReceipt: { messageId: number } | null = null;
    if (mailClient) {
      try {
        let to = task.assignee ? [task.assignee] : null;
        if (!to) {
          const watched = typeof store?.watchedAgents === 'function' ? await store.watchedAgents() : [];
          const groupAgents = watched.filter((w) => w.groupId === task.member.groupId).map((w) => w.agentName);
          to = groupAgents.length > 0 ? [groupAgents[0]] : ['BlueLake'];
        }

        mailReceipt = await mailClient.sendItem({
          kind: 'task',
          intent: 'action',
          subject: `[任務 #${issue.number}] ${task.title}`,
          summary: task.title,
          text: `任務 #${issue.number}：${task.title}\nIssue URL: ${issue.url}${task.body ? `\n\n${task.body}` : ''}`,
          links: [issue.url],
          sourceSession: `discord:${userId}`,
          to,
        });
      } catch (e) {
        log({ ev: 'task.mail.error', code: e.code ?? 'UNCONFIRMED' });
      }
    }

    if (typeof store?.audit === 'function') {
      await store.audit({
        groupId: task.member.groupId,
        actorType: 'member',
        actorId: 'discord:' + userId,
        action: 'discord.task.created',
        requestId: actionId,
        details: {
          issueNumber: issue.number,
          issueUrl: issue.url,
          title: task.title,
          repo: task.repo,
          mailReceipt: mailReceipt?.messageId ?? null,
        },
      });
    }

    return {
      ok: true,
      issue,
      mailReceipt,
      message: `已建立任務 #${issue.number}：${issue.url}`,
    };
  }

  return {
    stageTask,
    cancelTask,
    confirmTask,
    getPending: (id) => pending.get(id),
  };
}
