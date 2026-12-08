import { confirmMail, type HandoffDelivery, type PendingHandoff } from './handoff.mjs';
const queued: PendingHandoff = { state: 'queued', idempotencyKey: 'key', threadId: 'thread' };
// @ts-expect-error A queue acknowledgement has no Mail ID.
queued.messageId;
// @ts-expect-error Mail storage cannot assert agent ownership.
const taken: HandoffDelivery = { state: 'agent_accepted', idempotencyKey: 'key' };
const result = confirmMail(queued, {});
// @ts-expect-error Narrow by state before consuming storage evidence.
result.messageId;
if (result.state === 'mail_saved') result.messageId.toFixed();
// @ts-expect-error Only pending handoffs may be confirmed.
confirmMail(result, {});
