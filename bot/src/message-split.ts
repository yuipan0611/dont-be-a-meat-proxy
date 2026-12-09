// message-split.ts — split long text into Discord-sized messages (idea from LangBot's message_split,
// rewritten in TS; no code copied).
//
// Rules:
//  - each part is at most `max` UTF-16 code units (Discord's limit is 2000 characters);
//  - never cuts inside a surrogate pair (emoji stay whole);
//  - prefers to cut at a blank line, then a line break, then a space;
//  - a ``` code fence that is open at a cut is closed at the end of the part and reopened (with
//    the same language tag) at the start of the next, so every part renders on its own.

export const DISCORD_MAX = 2000;

const FENCE = /^\s*```(.*)$/;
/** A real language tag is short (ts, python, c++, …); anything else is not reopened as a tag. */
const LANG = /^[\w+#.-]{1,20}$/;

/** Language tag of the fence left open at the end of `text`, or null if none is open. */
function openFence(text: string, startOpen: string | null): string | null {
  let open = startOpen;
  for (const line of text.split('\n')) {
    const m = FENCE.exec(line);
    if (!m) continue;
    if (open !== null) { open = null; continue; }
    const after = m[1];
    if (after.includes('```')) continue; // opened and closed on the same line
    const tag = after.trim();
    open = LANG.test(tag) ? tag : '';
  }
  return open;
}

function isHighSurrogate(code: number) {
  return code >= 0xd800 && code <= 0xdbff;
}

/** Best cut position in text[0..limit]: blank line > newline > space > hard cut. */
function cutAt(text: string, limit: number): number {
  const window = text.slice(0, limit);
  const floor = Math.floor(limit / 2); // don't make tiny parts just to find a nice break
  for (const sep of ['\n\n', '\n', ' ']) {
    const i = window.lastIndexOf(sep);
    if (i >= floor) return i + sep.length;
  }
  let cut = limit;
  if (isHighSurrogate(text.charCodeAt(cut - 1))) cut -= 1;
  return cut;
}

export function splitMessage(input: string, max = DISCORD_MAX): string[] {
  if (!Number.isInteger(max) || max < 40) throw new Error('max must be an integer ≥ 40');
  const text = String(input ?? '');
  if (text.length <= max) return [text];

  const parts: string[] = [];
  let rest = text;
  let fence: string | null = null; // fence language carried into `rest`
  while (rest.length) {
    const prefix = fence === null ? '' : `\`\`\`${fence}\n`;
    const room = max - prefix.length;
    if (rest.length <= room) {
      parts.push(prefix + rest);
      break;
    }
    const closer = '\n```';
    // Reserve room for a closing fence in case this part ends inside one.
    let cut = cutAt(rest, room - closer.length);
    if (cut <= 0) cut = Math.max(1, room - closer.length);
    const body = rest.slice(0, cut);
    const stillOpen = openFence(body, fence);
    let part = prefix + body.replace(/\n+$/, '');
    if (stillOpen !== null) part += closer;
    parts.push(part);
    rest = rest.slice(cut).replace(/^\n+/, '');
    fence = stillOpen;
  }
  return parts;
}
