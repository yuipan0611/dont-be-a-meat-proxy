/** Pulls an invite code out of a pasted link (…?invite=CODE or …/join/CODE) or a bare code. */
export function parseInvite(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  let candidate = text;
  try {
    const url = new URL(text);
    candidate = url.searchParams.get('invite') ?? url.pathname.split('/').filter(Boolean).at(-1) ?? '';
  } catch {
    // not a link: treat as a bare code
  }
  const code = candidate.toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{3,31}$/.test(code) ? code : null;
}
