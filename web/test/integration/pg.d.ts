// Minimal typing for the `pg` driver used by TypeScript integration tests (no @types/pg dependency).
declare module 'pg' {
  interface QueryResult { rows: any[]; rowCount: number | null }
  class Pool {
    constructor(config?: { connectionString?: string; user?: string; options?: string; [key: string]: unknown });
    query(sql: string, args?: unknown[]): Promise<QueryResult>;
    connect(): Promise<{ query(sql: string, args?: unknown[]): Promise<QueryResult>; release(discard?: boolean): void }>;
    end(): Promise<void>;
  }
  const pg: { Pool: typeof Pool };
  export default pg;
  export type { Pool };
}

declare module '*/src/server.mjs' {
  export function createApp(options: Record<string, unknown>): import('node:http').Server;
}
declare module '*/src/teams/store.mjs' {
  export function createTeamStore(pool: unknown): any;
}
