#!/usr/bin/env node
// H-04 e2e harness: starts a throwaway local Mail (same helper as the integration tests), registers
// BlueLake / RedStone / the clock agent, writes state/hub.json, and runs until SIGTERM/SIGINT.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMailClient } from '../../client/mail-client.mjs';
import { startLocalMail } from '../../client/test/helpers/local-mail-server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const template = JSON.parse(await readFile(join(here, '..', '..', 'client', 'templates', 'hub-client.json'), 'utf8'));
const hub = await startLocalMail();
const senderTokens = {};
for (const name of [...template.peers, template.clock_agent]) {
  const op = createMailClient({ url: hub.url, token: hub.token, projectKey: template.project_key, agentName: name });
  await op.callTool('ensure_project', { human_key: template.project_key });
  const reg = await op.callTool('register_agent', { project_key: template.project_key, name, program: 'h04-e2e', model: 'claude' });
  await op.callTool('set_contact_policy', { project_key: template.project_key, agent_name: name, policy: 'open' });
  senderTokens[name] = reg.registration_token;
}
await mkdir(join(here, 'state'), { recursive: true });
await writeFile(join(here, 'state', 'hub.json'), JSON.stringify({ url: hub.url, token: hub.token, senderTokens, pid: process.pid }, null, 1));
console.log(`hub up at ${hub.url} (pid ${process.pid})`);
const stop = async () => { await hub.stop(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
