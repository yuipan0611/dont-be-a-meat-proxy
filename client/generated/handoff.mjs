/** Unknown external JSON enters here; additive server fields are tolerated.
 * Legacy Mail receipts may omit metadata, but must carry a positive safe ID.
 * A receipt for a different thread or a queue acknowledgement is not storage evidence.
 */
export function confirmMail(pending, raw) {
    const invalid = {
        state: 'unconfirmed', idempotencyKey: pending.idempotencyKey, reason: 'protocol',
    };
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        return invalid;
    const r = raw;
    if (typeof r.message_id !== 'number' || !Number.isSafeInteger(r.message_id) || r.message_id < 1 ||
        (r.status !== undefined && r.status !== 'saved') ||
        (r.thread_id !== undefined && r.thread_id !== pending.threadId) ||
        (r.created_ts !== undefined && typeof r.created_ts !== 'string') ||
        (r.idempotent_replay !== undefined && typeof r.idempotent_replay !== 'boolean'))
        return invalid;
    return {
        state: 'mail_saved', idempotencyKey: pending.idempotencyKey, messageId: r.message_id,
        threadId: r.thread_id, createdTs: r.created_ts,
        replay: r.idempotent_replay === true,
    };
}
export function deliveryLabel(delivery) {
    switch (delivery.state) {
        case 'queued': return '已排隊';
        case 'mail_saved': return `Mail 已儲存 #${delivery.messageId}`;
        case 'unconfirmed': return '保存結果未確認';
        default: {
            const exhaustive = delivery;
            return exhaustive;
        }
    }
}
