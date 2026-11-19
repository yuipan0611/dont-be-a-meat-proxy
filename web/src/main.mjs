import { access, lstat, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { createApp } from './server.mjs';
import { loadGroupMap,validGroup } from './group-map.mjs';
import { createData } from './data.mjs';
import { createAccountStore } from './auth/store.mjs';
import { createDeviceAccess } from '../../client/device-access.mjs';
import { createDeviceStore } from '../../client/device-store.mjs';
import { createSpoolApplier } from '../../client/token-applier.mjs';
const required = k => { if(!process.env[k]) throw new Error(`missing ${k}`); return process.env[k]; };
const secret = async k => (await readFile(required(k),'utf8')).trim();
const groupId=required('WEB_GROUP_ID');
const projectKey=required('MAIL_PROJECT_KEY');
if(!validGroup(groupId)||projectKey!==`/data/projects/${groupId}`)throw Error('Group / Mail project mismatch');
const map=await loadGroupMap(required('WEB_MAP_FILE'),groupId,{
  bundled:async()=>JSON.parse(await readFile(new URL('../.generated/architecture.json',import.meta.url),'utf8')),
});
const origin=required('WEB_ORIGIN');
if (new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin) throw new Error('WEB_ORIGIN must be an HTTPS origin without trailing slash');
if (!/^[\w.-]+\/[\w.-]+$/.test(map.repo)) throw new Error('invalid configured repo');
const guildId = required('DISCORD_GUILD_ID');
if (!/^[0-9]{17,20}$/.test(guildId)) throw new Error('invalid DISCORD_GUILD_ID');

const providerConfig = {
  discord: { clientId: required('DISCORD_APPLICATION_ID'), clientSecret: await secret('DISCORD_CLIENT_SECRET_FILE') },
};
for (const provider of ['github', 'google']) {
  const prefix = provider.toUpperCase() + '_OAUTH';
  const clientId = process.env[prefix + '_CLIENT_ID'];
  if (clientId) providerConfig[provider] = { clientId, clientSecret: await secret(prefix + '_CLIENT_SECRET_FILE') };
}
if (Object.values(providerConfig).some(config => !config.clientSecret)) throw new Error('empty OAuth client secret');

const spool = required('TOKEN_SPOOL_DIR');
const spoolOwner = await lstat(spool);
if (!spoolOwner.isDirectory() || spoolOwner.uid !== process.getuid() || (spoolOwner.mode & 0o777) !== 0o700) {
  throw new Error('TOKEN_SPOOL_DIR must be owned by the web UID and mode 0700');
}
await access(spool, constants.R_OK | constants.W_OK | constants.X_OK);

const user = 'hub_web_' + createHash('sha256').update(groupId).digest('hex').slice(0, 40);
const pool = new pg.Pool({
  host: required('HUB_PG_HOST'), database: 'hub', user, password: await secret('HUB_PG_PASSWORD_FILE'),
  max: 3, connectionTimeoutMillis: 5000, statement_timeout: 8000,
});
pool.on('error', () => process.stderr.write('web database connection error\n'));
const tokenText = await secret('MAIL_TOKEN_FILE');
const token = tokenText.match(/^HTTP_BEARER_TOKEN=([A-Za-z0-9_-]{32,128})$/m)?.[1] ?? tokenText;
const data = createData({ map, mailConfig: { url: required('MAIL_URL'), token, projectKey, agentName: 'HubGuide', groupId },
  githubToken: process.env.GITHUB_TOKEN_FILE ? await secret('GITHUB_TOKEN_FILE') : null });
try {
  const group = await pool.query('select id from public.groups where id = $1', [groupId]);
  if (!group.rowCount) throw new Error();
} catch {
  await pool.end();
  throw new Error('web database group unavailable, check migration and web-init');
}
const accounts = createAccountStore({ pool, groupId, guildId });
const devices = createDeviceAccess({
  store: createDeviceStore({ pool, groupId, actorType: 'member' }),
  applier: createSpoolApplier({ dir: spool, groupId }),
  hubUrl: origin, actorType: 'member',
  log: record => process.stderr.write(JSON.stringify(record) + '\n'),
});
const server = createApp({ data, accounts, devices, map, groupId, origin, providerConfig });
server.listen(8080,'0.0.0.0',()=>console.log('project guide listening on 8080'));
for(const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>server.close(async()=>{await pool.end();process.exit(0);}));
