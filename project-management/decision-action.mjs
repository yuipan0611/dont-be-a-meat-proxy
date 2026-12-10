import { randomUUID } from 'node:crypto';

export const decisionLabels = Object.freeze({ draft: '草稿', confirmed: '已確認', rejected: '已駁回', withdrawn: '已撤回', vetoed: '已否決' });
export const decisionStatuses = ['confirmed', 'rejected', 'withdrawn'];

// S2 can install an explicit approver policy here. Until then unknown policies fail closed.
export const canDecide = (member, policy = 's1') => policy === 's1' && member?.role === 'owner';

// Persist once before network IO. The exact body, author, timestamp and key survive retries.
export function decisionAction(decision, { status, memberId, discordUserId, memberName, now, actorId }) {
  if (!decisionStatuses.includes(status)) throw new Error('Invalid decision action');
  const key = randomUUID();
  return {
    key, status, memberId, discordUserId, memberName, now, ...(actorId && { actorId }),
    message: {
      project_key: `/data/projects/${decision.group_id}`,
      to: [decision.author_agent],
      subject: `[決策${decisionLabels[status]}] #${decision.draft_mail_id}`,
      topic: 'decision', thread_id: `decision-${decision.draft_mail_id}`, idempotency_key: key,
      body_md: JSON.stringify({ v: 1, kind: 'decision_status', draft_mail_id: decision.draft_mail_id,
        status, decided_by: memberName, decided_at: now }),
      convert_images: false,
    },
  };
}
