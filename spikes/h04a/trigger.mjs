#!/usr/bin/env node
// H-04a spike: create a fake Hub event. Usage: node trigger.mjs <id> [stdout-only]
import { writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const state = process.env.H04A_STATE || join(dirname(fileURLToPath(import.meta.url)), 'sandbox', 'state');
const [id, mode = ''] = process.argv.slice(2);
if (!id) { console.error('usage: trigger.mjs <id> [stdout-only]'); process.exit(1); }
mkdirSync(join(state, 'inbox'), { recursive: true });
appendFileSync(join(state, 'events.log'), JSON.stringify({ t: Date.now(), ev: 'trigger', id }) + '\n');
writeFileSync(join(state, 'inbox', `${id}.evt`), mode);
