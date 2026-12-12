// Diagnostic for R-05, not Discord/PG acceptance. Run from the repo root.
// Starts only its own disposable pinned Mail Compose project and removes its volumes.
// Requires local Docker; credentials are generated in a private temp dir and never printed.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:net';
const root=process.cwd(),mod=(p: string): Promise<any>=>import(pathToFileURL(join(root,p)));
const {createMailClient}=await mod('client/mail-client.mts');
const {waitForHealth}=await mod('ops/test/readiness.ts');
const {createMemoryStore}=await mod('bot/test/helpers/store-memory.ts');
const {seed,fakeButtonInteraction,FakeClock,GUILD}=await mod('bot/test/helpers/fakes.ts');
const {createDecisionsManager}=await mod('bot/src/decisions.ts');
const d=mkdtempSync(join(tmpdir(),'p3-real-mail-'));
const net=createServer();await new Promise<void>(r=>net.listen(0,'127.0.0.1',r));const port=(net.address() as import('node:net').AddressInfo).port;await new Promise(r=>net.close(r));
const project='p3-review-'+process.pid;
const env={...process.env,HUB_PRIVATE_DIR:d,HUB_MAIL_PORT:String(port)};
const run=(exe: string,args: string[])=>{const p=spawnSync(exe,args,{env,encoding:'utf8',timeout:180000});if(p.status!==0)throw new Error('local fixture command failed; private output suppressed');return p.stdout.trim();};
const dc=(...a)=>run('docker',['compose','-p',project,'-f',join(root,'deploy/compose.yaml'),...a]);
try{
 run('python3',[join(root,'ops/init-secrets'),'--state-dir',d]);
 const registry=JSON.parse(readFileSync(join(d,'tokens.json'),'utf8'));
 dc('up','-d','--wait','--wait-timeout','120','mail-a');
 const url='http://127.0.0.1:'+port+'/mcp/';
 await waitForHealth('http://127.0.0.1:'+port+'/health/liveness',{step:'p3-local-mail',headers:{authorization:'Bearer '+registry.upstream}});
 const client=createMailClient({url,token:registry.upstream,projectKey:'/data/projects/group-a',agentName:'HubBot'});
 await client.callTool('ensure_project',{human_key:'/data/projects/group-a'});
 await client.callTool('register_agent',{project_key:'/data/projects/group-a',name:'BlueLake',program:'p3-review',model:'none'});
 const observed: any[]=[]; const originalCall=client.callTool; client.callTool=async (...args)=>{try{return await originalCall(...args);}catch(e: any){observed.push({code:e.code,reason:e.reason,type:e.details?.type});throw e;}}; const logs: any[]=[],store=createMemoryStore(seed());
 await store.recordDecisionDraft({groupId:'group-a',draftMailId:1,authorAgent:'BlueLake',subject:'synthetic draft'});
 const manager=createDecisionsManager({store,discord:{},mailClient:client,clock:new FakeClock(),defaultGuildId:GUILD,log:e=>logs.push(e)});
 const ix=fakeButtonInteraction('decision:confirm:1');await manager.handleButton(ix);
 const dec=await store.getDecisionByMailId(1);
 console.log('real_pinned_mail: decision_DB='+dec.status+' mail_sync_error='+logs.some(x=>x.ev==='decision.mail_sync_error'));
 console.log('real_pinned_mail: error_codes='+JSON.stringify(observed)); try { await client.callTool('send_message',{project_key:'/data/projects/group-a',sender_name:'HubBot',to:['BlueLake'],subject:'synthetic writer probe',body_md:'synthetic only',thread_id:'p3-review-thread',idempotency_key:'b280588e-2e14-4d9a-a10f-e0a810e4c3d3'}); } catch(e: any) { console.log('real_pinned_mail: valid_thread_writer_error='+JSON.stringify({code:e.code,type:e.details?.type})); }
 console.log('real_pinned_mail: member_received_confirmation='+JSON.stringify(ix).includes('已轉為正式決策'));
}finally{try{dc('down','-v','--remove-orphans');}finally{rmSync(d,{recursive:true,force:true});}}
