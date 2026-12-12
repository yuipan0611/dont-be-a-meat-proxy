#!/usr/bin/env node
// H-04a spike: synchronous logger hook. Appends the hook event + time to <state>/events.log.
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const state = process.env.H04A_STATE || join(dirname(fileURLToPath(import.meta.url)), 'sandbox', 'state');
mkdirSync(state, { recursive: true });
let input: any = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch {}
appendFileSync(join(state, 'events.log'), JSON.stringify({
  t: Date.now(), ev: 'hook', hook: input.hook_event_name, tool: input.tool_name,
  session: input.session_id, reason: input.reason, transcript: input.transcript_path,
}) + '\n');
