import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function checkId(id, label) {
  if (typeof id !== 'string' || !id.trim() || id.includes('\0')) {
    throw new TypeError(`A nonempty ${label} is required`);
  }
  return id;
}

function emptyBoard(boardId) {
  return { boardId, revision: 0, items: [], conflicts: [], git: null };
}

function encodeSnapshot(boardId, next) {
  if (next?.boardId !== boardId || !Number.isSafeInteger(next.revision) || next.revision < 0 ||
      !Array.isArray(next.items) || !Array.isArray(next.conflicts)) {
    throw new TypeError('Invalid board snapshot returned by transaction');
  }
  return JSON.stringify(next);
}

function postgresStore(pool, groupId) {
  async function run(boardId, fn) {
    checkId(boardId, 'boardId');
    const client = await pool.connect();
    let discard = false;
    try {
      // READ COMMITTED takes a fresh snapshot after a competing first INSERT.
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const scope = await client.query(
        `SELECT set_config('git_board.group_id', $1, true)
           FROM git_board.login_groups WHERE login_role = SESSION_USER AND group_id = $1`, [groupId]);
      if (scope.rowCount !== 1) throw new Error('Pool login is not assigned to this board group');
      const keys = [groupId, boardId];
      if (fn) {
        await client.query(
          `INSERT INTO git_board.boards (group_id, board_id, snapshot) VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (group_id, board_id) DO NOTHING`,
          [...keys, JSON.stringify(emptyBoard(boardId))]);
      }
      const result = await client.query(
        `SELECT snapshot::text AS document FROM git_board.boards
          WHERE group_id = $1 AND board_id = $2` + (fn ? ' FOR UPDATE' : ''), keys);
      if (fn && result.rowCount !== 1) throw new Error('Cannot lock board');
      let board = result.rowCount ? JSON.parse(result.rows[0].document) : emptyBoard(boardId);
      if (fn) {
        const encoded = encodeSnapshot(boardId, await fn(board));
        const update = await client.query(
          `UPDATE git_board.boards SET snapshot = $3::jsonb WHERE group_id = $1 AND board_id = $2`,
          [...keys, encoded]);
        if (update.rowCount !== 1) throw new Error('Cannot persist board');
        board = JSON.parse(encoded);
      }
      await client.query('COMMIT');
      return board;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  }
  return run;
}

// Only retry individual SQLite lock acquisitions. The application callback runs once.
async function execWhenAvailable(db, sql) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      db.exec(sql);
      return;
    } catch (error) {
      if ((error.errcode & 255) !== 5 || Date.now() >= deadline) throw error;
      await delay(10 + Math.random() * 20);
    }
  }
}

function sqliteStore(filePath, groupId) {
  async function connect() {
    const { DatabaseSync } = await import('node:sqlite');
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
    // Set private permissions on creation, before SQLite opens the file.
    const file = await open(filePath, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
    try {
      if (!(await file.stat()).isFile()) throw new Error('Demo path must be a regular file');
    } finally {
      await file.close();
    }
    return new DatabaseSync(filePath);
  }

  return async function run(boardId, fn) {
    checkId(boardId, 'boardId');
    const db = await connect();
    try {
      await execWhenAvailable(db, 'PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = FULL');
      await execWhenAvailable(db, `CREATE TABLE IF NOT EXISTS boards (
        group_id TEXT NOT NULL, board_id TEXT NOT NULL, snapshot TEXT NOT NULL,
        PRIMARY KEY (group_id, board_id))`);
      // An IMMEDIATE writer holds the database write reservation across await.
      await execWhenAvailable(db, fn ? 'BEGIN IMMEDIATE' : 'BEGIN');
      const row = db.prepare('SELECT snapshot FROM boards WHERE group_id = ? AND board_id = ?')
        .get(groupId, boardId);
      let board = row ? JSON.parse(row.snapshot as string) : emptyBoard(boardId);
      if (fn) {
        const encoded = encodeSnapshot(boardId, await fn(board));
        db.prepare(`INSERT INTO boards (group_id, board_id, snapshot) VALUES (?, ?, ?)
          ON CONFLICT (group_id, board_id) DO UPDATE SET snapshot = excluded.snapshot`)
          .run(groupId, boardId, encoded);
        board = JSON.parse(encoded);
      }
      await execWhenAvailable(db, 'COMMIT');
      return board;
    } finally {
      // Closing also rolls back an unfinished transaction, including callback errors.
      db.close();
    }
  };
}

export function createBoardStore({ pool, groupId, demo }: {
  pool?: any, groupId: string | number, demo?: { filePath: string } | false | null,
}) {
  const group = checkId(Number.isSafeInteger(groupId) ? String(groupId) : groupId, 'groupId');
  let run;
  if (demo != null && demo !== false) {
    if (pool != null || typeof demo.filePath !== 'string' || !isAbsolute(demo.filePath)) {
      throw new TypeError('Demo requires an absolute demo.filePath and a dedicated file backend');
    }
    run = sqliteStore(demo.filePath, group);
  } else {
    if (typeof pool?.connect !== 'function') throw new TypeError('A host PostgreSQL pool is required');
    run = postgresStore(pool, group);
  }
  return {
    get: boardId => run(boardId),
    transact(boardId, fn) {
      if (typeof fn !== 'function') throw new TypeError('A transaction callback is required');
      return run(boardId, fn);
    }
  };
}
