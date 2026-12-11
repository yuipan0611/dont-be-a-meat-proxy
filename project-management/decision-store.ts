import { createHubDb } from '../client/hub-db.mjs';
import { canDecide, decisionAction, decisionStatuses } from './decision-action.ts';

export class DecisionError extends Error {
  declare status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const DECISION_COLS = `id, group_id, draft_mail_id::int as draft_mail_id, draft_id, author_agent, subject, summary, text,
  status, version, confirmed_by, confirmed_by_discord_id, confirmed_by_name,
  to_char(confirmed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as confirmed_at,
  decision_reason, discord_message_id, mail_action, mail_message_id, reminder_sent,
  to_char(reminder_sent_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as reminder_sent_at,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
  to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at`;

export function createDecisionStore({ pool, groupId: boundGroup, policy = 's1' }) {
  const { tx, scope, requireGroup, audit } = createHubDb({ pool, groupId: boundGroup });
  const q = (sql, values) => pool.query(sql, values);
  return {
    async recordDecisionDraft({ groupId, draftMailId, draftId, authorAgent, subject = '', summary = '', text = '', createdAt = null }) {
      requireGroup(groupId);
      const dId = draftId ?? `dec_${draftMailId}`;
      const r = await q(
        `insert into public.decisions (group_id, draft_mail_id, draft_id, author_agent, subject, summary, text, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, coalesce($8::timestamptz, now()))
         on conflict (group_id, draft_mail_id) do update set updated_at = now()
         returning ${DECISION_COLS}`,
        [groupId, draftMailId, dId, authorAgent, subject, summary, text, createdAt]
      );
      return r.rows[0];
    },

    async getDecisionByMailId(draftMailId) {
      const r = await q(`select ${DECISION_COLS} from public.decisions where group_id = ${scope} and draft_mail_id = $1`, [draftMailId]);
      return r.rows[0] ?? null;
    },

    async getDecisionByDraftId(draftId) {
      const r = await q(`select ${DECISION_COLS} from public.decisions where group_id = ${scope} and (draft_id = $1 or draft_mail_id::text = $1)`, [draftId]);
      return r.rows[0] ?? null;
    },

    async listDecisions(groupId, { status, limit = 50 }: { status?: string, limit?: number } = {}) {
      if (groupId !== boundGroup) return [];
      if (status) {
        const r = await q(
          `select ${DECISION_COLS} from public.decisions where group_id = $1 and status = $2 order by created_at desc, id desc limit $3`,
          [groupId, status, limit]
        );
        return r.rows;
      }
      const r = await q(
        `select ${DECISION_COLS} from public.decisions where group_id = $1 order by created_at desc, id desc limit $2`,
        [groupId, limit]
      );
      return r.rows;
    },

    async deliverDecision(request, send) {
      const { draftMailId, memberId, status } = request;
      if (!decisionStatuses.includes(status)) throw new Error('Invalid decision action');
      const lock = async c => {
        const r = await c.query(`select ${DECISION_COLS} from public.decisions where group_id = ${scope} and draft_mail_id = $1 for update`, [draftMailId]);
        return r.rows[0];
      };
      const authorize = async (c, id) => {
        const r = await c.query(`select role from public.members where group_id = ${scope} and id = $1 and status = 'active'`, [id]);
        if (!canDecide(r.rows[0], policy)) throw new DecisionError(403, 'Decision permission denied');
      };
      // This transaction commits even if the subsequent network request fails or the process dies.
      const prepared = await tx(async c => {
        const d = await lock(c);
        if (!d) throw new DecisionError(404, 'Decision not found');
        await authorize(c, memberId);
        if (d.status !== 'draft') return { already: true, decision: d };
        if (d.mail_action && d.mail_action.status !== status) throw new DecisionError(409, 'Another decision action is pending');
        if (!d.mail_action) await c.query(`update public.decisions set mail_action = $2 where group_id = ${scope} and draft_mail_id = $1`, [draftMailId, decisionAction(d, request)]);
        return null;
      });
      if (prepared) return prepared;
      // Row lock serializes separate bot processes, including retries after an unknown Mail result.
      return tx(async c => {
        const d = await lock(c);
        if (!d) throw new DecisionError(404, 'Decision not found');
        await authorize(c, memberId);
        if (d.status !== 'draft') return { already: true, decision: d };
        const a = d.mail_action;
        await authorize(c, a.memberId);
        const receipt = await send(a);
        if (!Number.isSafeInteger(receipt?.messageId) || receipt.messageId < 1) throw new Error('Mail receipt unconfirmed');
        const r = await c.query(`update public.decisions set status = $2, confirmed_by = $3,
          confirmed_by_discord_id = $4, confirmed_by_name = $5, confirmed_at = $6::timestamptz,
          updated_at = $6::timestamptz, version = version + 1, mail_message_id = $7
          where group_id = ${scope} and draft_mail_id = $1 returning ${DECISION_COLS}`,
          [draftMailId, a.status, a.memberId, a.discordUserId, a.memberName, a.now, receipt.messageId]);
        await audit({ groupId: boundGroup, actorType: 'member', actorId: a.actorId ?? ('discord:' + a.discordUserId),
          action: `${a.actorId ? 'web' : 'discord'}.decision.${a.status}`, requestId: a.key,
          details: { draft_mail_id: draftMailId, status: a.status, confirmed_by: a.memberName,
            confirmed_at: a.now, mail_message_id: receipt.messageId } }, c);
        return { already: false, decision: r.rows[0] };
      });
    },

  };
}
