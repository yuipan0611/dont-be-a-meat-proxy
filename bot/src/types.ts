// types.ts — small shared types for the bot (TypeScript port, 2026-12).

/** Structured JSON log line writer; every module takes one, tests pass a no-op. */
export type Log = (entry: Record<string, unknown>) => void;
export const noopLog: Log = () => {};
