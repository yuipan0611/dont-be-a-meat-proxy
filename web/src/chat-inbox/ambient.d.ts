// Shared masking rules live in client/mail-client.mjs (plain JS used by Mail, the bot and the memory bridge).
declare module '*/client/mail-client.mjs' {
  export const SECRET_RULES: ReadonlyArray<{ id: string; re: RegExp }>;
}
