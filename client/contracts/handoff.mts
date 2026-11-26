/** Mail storage evidence only. No state here proves an agent has taken ownership. */
export type PendingHandoff = {
  state: 'queued'; idempotencyKey: string; threadId: string;
};
export type SavedHandoff = {
  state: 'mail_saved'; idempotencyKey: string; messageId: number;
  threadId: string | undefined; createdTs: string | undefined; replay: boolean;
};
export type UnknownHandoff = {
  state: 'unconfirmed'; idempotencyKey: string; reason: 'protocol';
};
export type HandoffDelivery = PendingHandoff | SavedHandoff | UnknownHandoff;

/** Unknown external JSON enters here; additive server fields are tolerated.
 * Legacy Mail receipts may omit metadata, but must carry a positive safe ID.
 * A receipt for a different thread or a queue acknowledgement is not storage evidence.
 */
export function confirmMail(pending: PendingHandoff, raw: unknown): SavedHandoff | UnknownHandoff {
  const invalid: UnknownHandoff = {
    state: 'unconfirmed', idempotencyKey: pending.idempotencyKey, reason: 'protocol',
  };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return invalid;
  const r = raw as Record<string, unknown>;
  if (typeof r.message_id !== 'number' || !Number.isSafeInteger(r.message_id) || r.message_id < 1 ||
      (r.status !== undefined && r.status !== 'saved') ||
      (r.thread_id !== undefined && r.thread_id !== pending.threadId) ||
      (r.created_ts !== undefined && typeof r.created_ts !== 'string') ||
      (r.idempotent_replay !== undefined && typeof r.idempotent_replay !== 'boolean')) return invalid;
  return {
    state: 'mail_saved', idempotencyKey: pending.idempotencyKey, messageId: r.message_id,
    threadId: r.thread_id as string | undefined, createdTs: r.created_ts as string | undefined,
    replay: r.idempotent_replay === true,
  };
}

export function deliveryLabel(delivery: HandoffDelivery): string {
  switch (delivery.state) {
    case 'queued': return '已排隊';
    case 'mail_saved': return `Mail 已儲存 #${delivery.messageId}`;
    case 'unconfirmed': return '保存結果未確認';
    default: { const exhaustive: never = delivery; return exhaustive; }
  }
}
