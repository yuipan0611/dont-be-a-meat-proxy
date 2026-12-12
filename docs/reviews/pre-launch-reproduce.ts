// Diagnostic reproduction, not a passing acceptance suite. Run from the repo root.
// Uses synthetic data and loopback HTTP only; prints booleans, never live credentials.
import http from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const mod = (p: string): Promise<any> => import(pathToFileURL(join(process.cwd(),p)));
const {createBankProxy}=await mod('ops/bank-proxy/bank-proxy.ts');
const {createHindsightClient}=await mod('ops/memory-bridge/hindsight-client.ts');
const {createTaskService}=await mod('bot/src/task.ts');
const {createRequestBudget}=await mod('ops/llm-gateway/request-budget.ts');
const {runHook}=await mod('client/hub-hook.mts');
const {createFakeHub}=await mod('client/test/helpers/fake-hub.mts');
const {FakeClock}=await mod('client/test/helpers/fakes.mts');
const listen=async (h: http.RequestListener)=>{const s=http.createServer(h); await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));return s;};
const close=async (s: http.Server)=>{s.closeAllConnections(); await new Promise(r=>s.close(r));};
const addr=(s: http.Server)=>'http://127.0.0.1:'+(s.address() as import('node:net').AddressInfo).port;
const logs: any[]=[];
const proxy=await listen(createBankProxy({registry:{lookup:async()=>({tokenId:'tok_synthetic',groupId:'group-a',bankId:'group-a'})},upstreamUrl:'http://127.0.0.1:1',upstreamKey:'synthetic-upstream',log:x=>logs.push(x)}));
try{await (await fetch(addr(proxy)+'/mcp/group-b/?key=SYNTHETIC_QUERY_SECRET',{headers:{authorization:'Bearer synthetic-device'}})).text(); console.log('bank-proxy_query_persisted_in_log='+logs.some(x=>JSON.stringify(x).includes('SYNTHETIC_QUERY_SECRET')));}finally{await close(proxy);}
const hs=await listen((q,r)=>{r.writeHead(500);r.end('Bearer SYNTHETIC_BACKEND_SECRET');});
try{await createHindsightClient({url:addr(hs),apiKey:'synthetic-only'}).retain('group-a',{content:'synthetic'});}catch(e: any){console.log('bridge_error_contains_backend_body='+e.message.includes('SYNTHETIC_BACKEND_SECRET'));}finally{await close(hs);}
let writes=0,checks=0;
const task=createTaskService({store:{findMemberByDiscord:async()=>{checks++;return null;}},github:{createIssue:async()=>{writes++;return{number:1,url:'https://example.invalid/issues/1'};}}});
const member={memberId:'synthetic',groupId:'group-a',status:'active'};
const staged=task.stageTask({member,creatorDiscordId:'synthetic',title:'synthetic task'});
member.status='revoked';task.getPending(staged.actionId).createdAt=0;
const confirmed=await task.confirmTask({actionId:staged.actionId,userId:'synthetic'});
console.log('expired_revoked_task_issue_created='+Boolean(confirmed.ok&&writes===1)+' membership_checks='+checks);
const dir=mkdtempSync(join(tmpdir(),'p3-review-'));
try{
 const ledger=join(dir,'ledger.json'),date=Date.parse('2026-11-18T01:00:00Z');
 writeFileSync(ledger,JSON.stringify({v:1,days:{'2026-11-18':{spentMicros:'invalid'}},open:{}}));
 const b=createRequestBudget({file:ledger,dailyLimit:1,clock:{now:()=>date}});
 let allowed=0;for(let i=0;i<3;i++){if(b.reserve(String(i),'bot')){allowed++;b.charge(String(i));}}
 console.log('malformed_ledger_daily_limit=1 allowed='+allowed);
 const data=join(dir,'new-data');const prev=process.umask(0o022);
 try{
 writeFileSync(join(dir,'hub-client.json'),JSON.stringify({v:1,group_id:'group-a',project_key:'/data/projects/group-a',hub_mail_url:'https://example.invalid/mcp/',agents:{darwin:'BlueLake'},peers:['BlueLake','RedStone']}));
 const hub=createFakeHub();hub.down();
 await runHook('checkpoint',{input:{summary:'synthetic summary',text:'PRIVATE HANDOFF TEXT'},env:{CLAUDE_PROJECT_DIR:dir,HUB_DATA_DIR:data,HUB_TOKEN:'synthetic-only',HUB_AGENT:'BlueLake'},deps:{platform:'darwin',clock:new FakeClock(date),createClient:()=>hub.client('BlueLake'),workRevision:()=> 'synthetic'}});
 const file=join(data,'outbox',readdirSync(join(data,'outbox'))[0]);
 console.log('client_data_mode='+(statSync(data).mode&0o777).toString(8)+' outbox_mode='+(statSync(file).mode&0o777).toString(8)+' contains_private_text='+readFileSync(file,'utf8').includes('PRIVATE HANDOFF TEXT'));
 }finally{process.umask(prev);}
}finally{rmSync(dir,{recursive:true,force:true});}
