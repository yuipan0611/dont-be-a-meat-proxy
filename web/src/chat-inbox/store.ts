// 聊天收件匣的資料存取。全部經過 pawprint_team.chat_* 函式（它們先驗證組員身分）；
// 貼上白板、撤銷、改內容時，項目狀態和白板快照在同一個交易裡一起改。

import { createHash, randomUUID } from 'node:crypto';
import type { BoardState, ChatKind, ChatNoteItem } from '../../../ops/chat-inbox/board-note.ts';
import { removeNote, upsertNote } from '../../../ops/chat-inbox/board-note.ts';
import type { LineMessage } from './line-export.ts';

export interface Queryable {
  query(sql: string, args?: unknown[]): Promise<{ rows: any[] }>;
}
export interface PoolLike extends Queryable {
  connect(): Promise<Queryable & { release(discard?: boolean): void }>;
}

export type ChatStatus = 'proposed' | 'posted' | 'dismissed';
export const CHAT_KINDS: readonly ChatKind[] = ['decision', 'task', 'question', 'progress', 'meeting'];
const CHUNK = 5000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export class ChatInboxError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface UploadResult {
  sourceId: string; total: number; inserted: number; repeated: boolean;
}

export function createChatInboxStore(pool: PoolLike) {
  const rows = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows;

  // 鎖的順序（全部路徑一致，避免 deadlock）：先鎖白板，再動收件匣項目。bot 的自動貼上與 📌 也是這個順序。
  async function lockBoard(client: Queryable, token: string, team: string): Promise<BoardState | null> {
    const [row] = (await client.query('select pawprint_team.read_board($1,$2,$3,true) as snapshot', [token, team, 'main'])).rows;
    return row?.snapshot ?? null;
  }
  function needBoard(board: BoardState | null): BoardState {
    if (!board) throw new ChatInboxError(404, '找不到這個小組的白板。');
    return board;
  }
  async function writeBoard(client: Queryable, token: string, team: string, board: BoardState) {
    const [row] = (await client.query('select pawprint_team.write_board($1,$2,$3,$4) as ok', [token, team, 'main', JSON.stringify(board)])).rows;
    if (!row?.ok) throw new ChatInboxError(403, '目前無法寫入白板。');
  }
  async function decide(client: Queryable, token: string, team: string, item: string, action: string, note: string | null) {
    const [row] = (await client.query('select * from pawprint_team.chat_decide($1,$2,$3,$4,$5)', [token, team, item, action, note])).rows;
    return row ?? null;
  }
  // 狀態改完後，在同一個交易裡讀回完整的一列（和收件匣列表同樣的欄位）。
  async function itemRow(client: Queryable, token: string, team: string, item: string) {
    const [row] = (await client.query('select * from pawprint_team.chat_item($1,$2,$3)', [token, team, item])).rows;
    return row;
  }
  const asNote = (row: any): ChatNoteItem => ({
    id: row.id, kind: row.kind, title: row.title, detail: row.detail, owners: row.owners ?? [],
    due_date: row.due_date, due_text: row.due_text, meeting_at: row.meeting_at,
    source_kind: row.source_kind, source_label: row.source_label, first_sent_at: row.first_sent_at,
  });

  async function transaction<T>(work: (client: Queryable) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      try { await client.query('rollback'); } catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  return {
    /** after = 上一頁最後一項的 id。 */
    inbox: (token: string, team: string, status: ChatStatus, after: string | null, limit = 50) =>
      rows('select * from pawprint_team.chat_inbox($1,$2,$3,$4,$5)', [token, team, status, limit, after]),
    status: (token: string, team: string) => rows('select * from pawprint_team.chat_inbox_status($1,$2)', [token, team]),
    sources: (token: string, team: string, item: string) =>
      rows('select * from pawprint_team.chat_item_sources($1,$2,$3)', [token, team, item]),
    discordChannels: (token: string, team: string) => rows('select * from pawprint_team.chat_discord_channels($1,$2)', [token, team]),
    async setDiscordSource(token: string, team: string, channel: string, enabled: boolean) {
      return (await rows('select pawprint_team.chat_set_discord_source($1,$2,$3,$4) as ok', [token, team, channel, enabled]))[0].ok as boolean;
    },
    async retry(token: string, team: string, source: string) {
      return (await rows('select pawprint_team.chat_retry($1,$2,$3) as n', [token, team, source]))[0].n as number;
    },

    /**
     * 上傳 LINE 匯出。超過 5000 則分段，每段用「檔案雜湊＋段號」當重傳判斷。
     * 整個檔案在同一個交易裡：任何一段失敗（例如超過每小時上限）就全部不匯入。
     */
    uploadLine: (token: string, team: string, label: string, fileText: string, messages: LineMessage[]) =>
      transaction(async (client): Promise<UploadResult | null> => {
        const fileSha = sha(fileText);
        const result: UploadResult = { sourceId: '', total: 0, inserted: 0, repeated: true };
        for (let i = 0; i < messages.length; i += CHUNK) {
          const part = messages.slice(i, i + CHUNK);
          const [row] = (await client.query('select * from pawprint_team.chat_upload_line($1,$2,$3,$4,$5)', [
            token, team, label, i === 0 ? fileSha : sha(fileSha + ':' + i / CHUNK), JSON.stringify(part),
          ])).rows;
          if (!row) return null;
          result.sourceId = row.source_id;
          result.total += row.total;
          result.inserted += row.repeated ? 0 : row.inserted;
          result.repeated &&= row.repeated;
        }
        return result;
      }),

    /** proposed → posted：在白板上貼一張便利貼。 */
    post: (token: string, team: string, item: string) => transaction(async client => {
      const noteId = 'chat-' + item;
      const board = needBoard(await lockBoard(client, token, team));
      const row = await decide(client, token, team, item, 'post', noteId);
      if (!row) throw new ChatInboxError(409, '這一項已經處理過了，請重新整理。');
      upsertNote(board, asNote(row), 'chat-post-' + randomUUID());
      await writeBoard(client, token, team, board);
      return itemRow(client, token, team, item);
    }),

    /** posted → proposed：從白板拿掉，退回收件匣。 */
    unpost: (token: string, team: string, item: string) => transaction(async client => {
      const board = needBoard(await lockBoard(client, token, team));
      const row = await decide(client, token, team, item, 'unpost', null);
      if (!row) throw new ChatInboxError(409, '這一項已經不在白板上了，請重新整理。');
      removeNote(board, row.previous_note_id, 'chat-unpost-' + randomUUID());
      await writeBoard(client, token, team, board);
      return itemRow(client, token, team, item);
    }),

    async dismiss(token: string, team: string, item: string) {
      return transaction(async client => {
        if (!await decide(client, token, team, item, 'dismiss', null)) throw new ChatInboxError(409, '這一項已經處理過了，請重新整理。');
        return itemRow(client, token, team, item);
      });
    },
    async restore(token: string, team: string, item: string) {
      return transaction(async client => {
        if (!await decide(client, token, team, item, 'restore', null)) throw new ChatInboxError(409, '這一項已經處理過了，請重新整理。');
        return itemRow(client, token, team, item);
      });
    },

    /** 改類型、標題或細節；已經在白板上的，便利貼一起更新。 */
    edit: (token: string, team: string, item: string, kind: ChatKind, title: string, detail: string) => transaction(async client => {
      const board = await lockBoard(client, token, team);
      const [ok] = (await client.query('select pawprint_team.chat_edit($1,$2,$3,$4,$5,$6) as ok', [token, team, item, kind, title, detail])).rows;
      if (!ok?.ok) throw new ChatInboxError(404, '找不到這一項。');
      const row = await itemRow(client, token, team, item);
      if (row?.status === 'posted' && board) {
        if (board.items.some(i => i.id === row.note_id)) {
          upsertNote(board, asNote(row), 'chat-edit-' + randomUUID());
          await writeBoard(client, token, team, board);
        }
      }
      return row;
    }),
  };
}

export type ChatInboxStore = ReturnType<typeof createChatInboxStore>;
