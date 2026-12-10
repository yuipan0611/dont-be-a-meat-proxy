// Shared masking rules live in client/mail-client.mjs (plain JS used by Mail, the bot and the memory bridge).
declare module '*/client/mail-client.mjs' {
  export const SECRET_RULES: ReadonlyArray<{ id: string; re: RegExp }>;
}

// The board operation rules (plain JS shared with the classic board and Agent API).
declare module '*/git-board/api/operations.mjs' {
  export function applyOp(state: unknown, op: unknown, actor: { id: string; name: string }): number;
}
