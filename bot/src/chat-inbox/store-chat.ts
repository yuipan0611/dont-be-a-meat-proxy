// 聊天收件匣的資料存取（bot 用 service_role 直接讀寫 public.chat_*）。
// 自動貼上白板：同一個交易裡先鎖小組白板（pawprint_team.boards for update），再新增項目、貼便利貼。

import type pg from 'pg';
import { noteIdFor, upsertNote, type BoardState } from '../../../ops/chat-inbox/board-note.ts';
import type { BatchMessage, ClassifiedItem } from './classify.ts';
import type { Prefilter } from './prefilter.ts';
import type { DiscordSourceStore } from './discord-source.ts';

export interface ChatSourceRef { id: string; teamId: string; kind: string; label: string }
export interface PendingMessage extends BatchMessage { kind: string }
export interface FinishResult { inserted: number; posted: number; duplicates: number }

export interface ChatStore {
  /** 有待整理訊息、可以開始整理的來源（最久沒整理的優先）。Discord 要累積夠多或等夠久，LINE 上傳立刻整理。 */
  readySource(a: { now: Date; discordMinMessages: number; discordMaxWaitMs: number }): Promise<ChatSourceRef | null>;
  pending(sourceId: string, now: Date, limit: number): Promise<PendingMessage[]>;
  /** first 之前的幾則（依 (sent_at, id) 排序，同一分鐘的前一則也算）。 */
  context(sourceId: string, first: { sentAt: Date; id: number }, limit: number): Promise<BatchMessage[]>;
  memberNames(teamId: string): Promise<string[]>;
  /** 今天（台北日）已花掉的 AI 請求數。 */
  requestsSince(since: Date): Promise<number>;
  /** 開一批：被規則丟掉的直接記原因；要送 AI 的標成 keep。回傳批次 id。 */
  beginBatch(sourceId: string, trigger: string, kept: number[], dropped: Array<{ id: number; reason: Prefilter }>): Promise<number>;
  finishBatch(a: { batchId: number; source: ChatSourceRef; items: ClassifiedItem[]; autoPostMin: number; llmRequests: number }): Promise<FinishResult>;
  /** countAttempt=false：不是訊息本身的問題（例如每日額度用完），不扣重試次數。 */
  failBatch(a: { batchId: number; code: string; llmRequests: number; retryAfter: Date; countAttempt?: boolean }): Promise<void>;
  /** 程式在批次中途被重啟時，那批會一直是 running：開始太久的就當失敗，訊息放回佇列。回傳收回幾批。 */
  recoverStale(startedBefore: Date): Promise<number>;
}

export function createPgChatStore({ pool }: { pool: pg.Pool }): ChatStore & DiscordSourceStore {
  const rows = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows;
  async function tx<T>(work: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (e) {
      try { await client.query('rollback'); } catch { discard = true; }
      throw e;
    } finally {
      client.release(discard);
    }
  }
  const toMessage = (r: any): PendingMessage => ({
    id: Number(r.id), externalKey: r.external_key, sentAt: new Date(r.sent_at), speaker: r.speaker, body: r.body, kind: r.kind,
  });

  return {
    async discordDue(now, limit) {
      return (await rows(`
        select id, external_ref, guild_id, cursor, label from public.chat_sources
         where kind = 'discord' and enabled and (next_fetch_at is null or next_fetch_at <= $1)
         order by next_fetch_at nulls first, created_at limit $2`, [now, limit]))
        .map(r => ({ id: r.id, channelId: r.external_ref, guildId: r.guild_id, cursor: r.cursor, label: r.label }));
    },
    saveDiscord: ({ sourceId, messages, cursor, nextFetchAt, label }) => tx(async c => {
      let saved = 0;
      // 先更新（鎖住）來源再寫訊息：和 📌 一樣的順序，兩邊同時碰到同一則訊息也不會互卡。
      // 來源在讀取途中被關掉也照樣記 cursor；enabled 不動。
      await c.query(`update public.chat_sources set cursor = $2, next_fetch_at = $3, label = coalesce($4, label) where id = $1`,
        [sourceId, cursor, nextFetchAt, label ?? null]);
      if (messages.length) {
        const { rowCount } = await c.query(`
          insert into public.chat_messages (source_id, external_key, sent_at, speaker, speaker_ref, mention_refs, body, masked, kind)
          select $1, m.external_key, m.sent_at, m.speaker, m.speaker_ref, m.mention_refs, m.body, m.masked, m.kind
            from jsonb_to_recordset($2::jsonb) as m(external_key text, sent_at timestamptz, speaker text, speaker_ref text,
                 mention_refs text[], body text, masked text[], kind text)
          on conflict (source_id, external_key) do nothing`,
        [sourceId, JSON.stringify(messages.map(m => ({
          external_key: m.externalKey, sent_at: m.sentAt.toISOString(), speaker: m.speaker, speaker_ref: m.speakerRef,
          mention_refs: m.mentionRefs, body: m.body, masked: m.masked, kind: m.kind,
        })))]);
        saved = rowCount ?? 0;
      }
      return saved;
    }),
    async deferDiscord(sourceId, nextFetchAt) {
      await pool.query(`update public.chat_sources set next_fetch_at = $2 where id = $1`, [sourceId, nextFetchAt]);
    },
    async readySource({ now, discordMinMessages, discordMaxWaitMs }) {
      const [r] = await rows(`
        select s.id, s.team_id, s.kind, s.label
          from public.chat_sources s
          join lateral (
            select count(*) as n, min(m.created_at) as oldest
              from public.chat_messages m
             where m.source_id = s.id and m.batch_id is null and m.attempts < 3
               and (m.retry_after is null or m.retry_after <= $1)
          ) p on p.n > 0
         where s.enabled
           and (s.kind <> 'discord' or p.n >= $2 or p.oldest <= $1 - make_interval(secs => $3 / 1000.0))
         order by p.oldest
         limit 1`, [now, discordMinMessages, discordMaxWaitMs]);
      return r ? { id: r.id, teamId: r.team_id, kind: r.kind, label: r.label } : null;
    },
    async pending(sourceId, now, limit) {
      return (await rows(`
        select id, external_key, sent_at, speaker, body, kind from public.chat_messages
         where source_id = $1 and batch_id is null and attempts < 3 and (retry_after is null or retry_after <= $2)
         order by sent_at, id limit $3`, [sourceId, now, limit])).map(toMessage);
    },
    async context(sourceId, first, limit) {
      return (await rows(`
        select id, external_key, sent_at, speaker, body, kind from public.chat_messages
         where source_id = $1 and (sent_at, id) < ($2, $3) and kind = 'text' and (prefilter is null or prefilter = 'keep')
         order by sent_at desc, id desc limit $4`, [sourceId, first.sentAt, first.id, limit])).map(toMessage).reverse();
    },
    async memberNames(teamId) {
      return (await rows(`
        select a.display_name from pawprint_team.members m join pawprint_team.accounts a on a.id = m.account_id
         where m.team_id = $1 order by m.joined_at`, [teamId])).map(r => r.display_name);
    },
    async requestsSince(since) {
      return Number((await rows('select coalesce(sum(llm_requests), 0) as n from public.chat_batches where started_at >= $1', [since]))[0].n);
    },
    beginBatch: (sourceId, trigger, kept, dropped) => tx(async c => {
      const { rows: [b] } = await c.query(
        `insert into public.chat_batches (source_id, trigger, status) values ($1, $2, 'running') returning id`, [sourceId, trigger]);
      if (dropped.length) {
        await c.query(`update public.chat_messages m set prefilter = d.reason, batch_id = $2
          from unnest($3::bigint[], $4::text[]) as d(id, reason) where m.id = d.id and m.source_id = $1 and m.batch_id is null`,
        [sourceId, b.id, dropped.map(d => d.id), dropped.map(d => d.reason)]);
      }
      if (kept.length) {
        await c.query(`update public.chat_messages set prefilter = 'keep', batch_id = $2
          where id = any($3::bigint[]) and source_id = $1 and batch_id is null`, [sourceId, b.id, kept]);
      }
      return Number(b.id);
    }),
    finishBatch: ({ batchId, source, items, autoPostMin, llmRequests }) => tx(async c => {
      const result: FinishResult = { inserted: 0, posted: 0, duplicates: 0 };
      const wantsBoard = items.some(i => i.confidence >= autoPostMin);
      const { rows: [boardRow] } = wantsBoard
        ? await c.query(`select snapshot from pawprint_team.boards where team_id = $1 and board_id = 'main' for update`, [source.teamId])
        : { rows: [] as any[] };
      const board: BoardState | null = boardRow?.snapshot ?? null;
      for (const item of items) {
        const { rows: [row] } = await c.query(`
          insert into public.chat_items (team_id, source_id, batch_id, item_key, kind, title, detail, owners, due_date, due_text,
                                         meeting_at, confidence, origin)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'ai')
          on conflict (team_id, item_key) do nothing returning id`,
        [source.teamId, source.id, batchId, item.itemKey, item.kind, item.title, item.detail, item.owners, item.dueDate,
          item.dueText, item.meetingAt, item.confidence]);
        if (!row) { result.duplicates++; continue; }
        result.inserted++;
        await c.query('insert into public.chat_item_messages (item_id, message_id) select $1, unnest($2::bigint[]) on conflict do nothing',
          [row.id, item.messageIds]);
        if (board && item.confidence >= autoPostMin) {
          const { rows: [first] } = await c.query('select min(sent_at) as at from public.chat_messages where id = any($1::bigint[])', [item.messageIds]);
          upsertNote(board, {
            id: row.id, kind: item.kind, title: item.title, detail: item.detail, owners: item.owners,
            due_date: item.dueDate, due_text: item.dueText, meeting_at: item.meetingAt,
            source_kind: source.kind, source_label: source.label, first_sent_at: first.at,
          }, 'chat-auto-' + row.id);
          await c.query(`update public.chat_items set status = 'posted', note_id = $2, auto_posted = true where id = $1`,
            [row.id, noteIdFor(row.id)]);
          result.posted++;
        }
      }
      if (board && result.posted) {
        await c.query(`update pawprint_team.boards set snapshot = $2 where team_id = $1 and board_id = 'main'`, [source.teamId, JSON.stringify(board)]);
      }
      await c.query(`update public.chat_batches set status = 'done', llm_requests = $2, finished_at = now() where id = $1`, [batchId, llmRequests]);
      return result;
    }),
    async failBatch({ batchId, code, llmRequests, retryAfter, countAttempt = true }) {
      await tx(async c => {
        await c.query(`update public.chat_batches set status = 'failed', error_code = $2, llm_requests = $3, finished_at = now() where id = $1`,
          [batchId, code.slice(0, 80), llmRequests]);
        // 送 AI 的那些放回佇列（attempts +1，晚點再試）；被規則丟掉的維持丟掉。
        await c.query(`update public.chat_messages set batch_id = null, attempts = attempts + $3, retry_after = $2
          where batch_id = $1 and prefilter = 'keep'`, [batchId, retryAfter, countAttempt ? 1 : 0]);
      });
    },
    recoverStale: startedBefore => tx(async c => {
      // 不知道中斷前有沒有送出 AI 請求，保守地算 1 次，免得超過每日額度。
      const { rows: stale } = await c.query(`
        update public.chat_batches b set status = 'failed', error_code = 'STALE', llm_requests = greatest(b.llm_requests, 1), finished_at = now()
         where b.id in (select id from public.chat_batches where status = 'running' and started_at < $1 for update skip locked)
        returning b.id`, [startedBefore]);
      if (!stale.length) return 0;
      await c.query(`update public.chat_messages set batch_id = null, attempts = attempts + 1, retry_after = null
        where batch_id = any($1::bigint[]) and prefilter = 'keep'`, [stale.map(r => r.id)]);
      return stale.length;
    }),
  };
}
