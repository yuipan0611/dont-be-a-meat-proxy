#!/usr/bin/env node
// H-04a spike: latency table from sandbox/state/events.log + the session transcripts it names.
// trigger -> watcher detect -> wake reminder in Claude's context -> "ACK <id>" reply.
// Usage: node analyze.ts [scenario ...]   (works on macOS and Windows)
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const state = process.env.H04A_STATE || join(here, 'sandbox', 'state');
const lines = (p: string): any[] => readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const evs = lines(join(state, 'events.log'));
const msgs: { t: number; kind: string; text: string }[] = [];
for (const p of new Set(evs.map((e) => e.transcript).filter(Boolean))) {
  if (!existsSync(p)) continue;
  for (const e of lines(p)) {
    if (e.type !== 'user' && e.type !== 'assistant') continue;
    const c = e.message.content;
    const text = typeof c === 'string' ? c : c.map((b) => b.text || '').join(' ');
    msgs.push({ t: Date.parse(e.timestamp), kind: e.type, text });
  }
}
msgs.sort((a, b) => a.t - b.t);
const want = new Set(process.argv.slice(2));
let scen: string | null = null;
console.log('| scenario | event id | trigger→detect (s) | trigger→reminder in context (s) | trigger→ACK reply (s) | delivered with |');
console.log('|---|---|---|---|---|---|');
for (const e of evs) {
  if (e.ev === 'scenario') scen = e.name;
  if (e.ev !== 'trigger' || (want.size && !want.has(scen))) continue;
  const { id, t: t0 } = e;
  const det = evs.find((x) => x.ev === 'detect' && x.ids?.includes(id) && x.t >= t0);
  const rem = msgs.find((m) => m.t >= t0 - 1000 && m.kind === 'user' && m.text.includes(id));
  const ack = msgs.find((m) => m.t >= t0 - 1000 && m.kind === 'assistant' && m.text.includes('ACK') && m.text.includes(id));
  const f = (v?: number) => (v ? ((v - t0) / 1000).toFixed(2) : 'n/a');
  console.log(`| ${scen} | ${id} | ${f(det?.t)} | ${f(rem?.t)} | ${f(ack?.t)} | ${det ? det.ids.join(',') : 'n/a'} |`);
}
