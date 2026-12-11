import type { AddressInfo } from 'node:net';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {runMap} from '../scripts/map-cli.mjs';
import {exampleEnvKeys} from '../scripts/map-files.mjs';
import {readMapNotes} from '../scripts/map-notes.mjs';
import {createBankProxy} from '../../ops/bank-proxy/bank-proxy.mjs';

async function fixture(t, files: Record<string, string | Buffer>) {
 const dir=await mkdtemp(join(tmpdir(),'hub-map-init-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 for(const [path,body] of Object.entries(files)){
  await mkdir(dirname(join(dir,path)),{recursive:true});
  await writeFile(join(dir,path),body);
 }
 return realpath(dir);
}

async function listen(t, handler) {
 const server=createServer(handler);
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 return new URL('http://127.0.0.1:'+(server.address() as AddressInfo).port);
}

const files={
 'README.md':'# 小組作品\n\n查詢課程開課資料。\n',
 'package.json':'{"dependencies":{"next":"1"}}',
 'web/page.tsx':`import {getCourse} from '../api/routes.js';
 export const Page = () => fetch('http://api:3000/list?secret=HTTP_VALUE_ONLY').then(getCourse);`,
 'api/routes.js':`export function getCourse(pass = 'CODE_VALUE_ONLY') { return 'postgres://user:DB_VALUE_ONLY@db/class'; }`,
 'compose.yaml':`services:
  web:
    build: ./web
    depends_on:
      api:
        condition: service_started
  api:
    build: ./api
  db:
    image: postgres:16
`,
 '.env':'MAIL_PROVIDER_TOKEN=REAL_ENV_VALUE_ONLY',
 '.env.example':'DATABASE_URL=postgres://someone:EXAMPLE_VALUE_ONLY@unrelated/abc\nPROVIDER_TOKEN=OTHER_ENV_VALUE_ONLY',
};

test('init writes a validated annotated draft, infers connections and previews it', async t=>{
 const dir=await fixture(t,files);
 const server=await runMap(['init',dir,'--offline','--out',join(dir,'site')]);
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const text=await readFile(join(dir,'hub-map.yaml'),'utf8');
 assert.match(text,/description:.*草稿：請確認/);
 assert.match(text,/name:.*草稿：請確認/);
 assert.doesNotMatch(text,/VALUE_ONLY|unrelated|PROVIDER_TOKEN|REAL_ENV/);
 const notes=await readMapNotes(dir);
 assert.match(notes.description,/查詢課程/);
 assert(notes.flows.length>=2&&notes.flows.length<=3);
 const map=await (await fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port+'/map.json')).json();
 for(const [from,to,protocol] of [['web','api','HTTP'],['api','db','PostgreSQL'],['web','api','Compose'],['web','api','import']]){
  assert(map.atlas.connections.some(e=>e.from===from&&e.to===to&&e.protocol.includes(protocol)),protocol);
 }
 assert.match(map.atlas.services.find(s=>s.id==='db').description,/資料庫/);
});

test('existing map and draft are preserved, and each preview uses its generated draft',async t=>{
 const original='project: 手寫原稿\nhide: [hidden]\n';
 const dir=await fixture(t,{...files,'hub-map.yaml':original,'hidden/example.js':'function privateCode() {}'});
 const out=join(dir,'site');
 const server=await runMap(['init',dir,'--offline','--out',out]);
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 assert.equal(await readFile(join(dir,'hub-map.yaml'),'utf8'),original);
 const draft=await readFile(join(dir,'hub-map.draft.yaml'),'utf8');
 assert.match(draft,/小組作品/);
 const map=JSON.parse(await readFile(join(out,'map.json'),'utf8'));
 assert.equal(map.project,'小組作品');
 assert(!map.atlas.modules.some(module=>module.path.startsWith('hidden/')));
 await assert.rejects(runMap(['init',dir,'--offline','--out',out]),/hub-map.draft.yaml.*已存在/);
 assert.equal(await readFile(join(dir,'hub-map.draft.yaml'),'utf8'),draft);
});

test('sample env extracts assignment names even when values are invalid UTF-8',async t=>{
 const value=Buffer.concat([Buffer.from('export DATABASE_URL='),Buffer.from([255,0,254]),Buffer.from('\nPUBLIC_HTTP_URL=abc=def\n')]);
 const dir=await fixture(t,{'.env':'SECRET_ENV=not_an_example','.env.example':value});
 assert.deepEqual(await exampleEnvKeys(dir),['DATABASE_URL','PUBLIC_HTTP_URL']);
});

test('large projects send only bounded, allowlisted facts; invalid LLM output falls back', async t=>{
 const extra=Object.fromEntries(Array.from({length:635},(_,i)=>['zzz/file-'+i+'.txt','']));
 const dir=await fixture(t,{...files,...extra,'z/SECRET_FILE_VALUE_ONLY.js':'export function SECRET_FN_VALUE_ONLY() {}'});
 const requests=[];
 const endpoint=await listen(t,async (req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  requests.push({path:req.url,auth:req.headers.authorization,body});
  res.setHeader('content-type','application/json');
  res.end('{"description":[],"services":{"s999":{"name":"無效"}}}');
 });
 const log=[],out=join(dir,'site');
 const options={hub:{url:endpoint,token:'local-fake-token'},log:line=>log.push(line),confirm:()=>false};
 const first=await runMap(['init',dir,'--out',out],options);
 await new Promise(resolve=>first.close(resolve));
 assert.equal(requests.length,0);
 const offline=await readFile(join(dir,'hub-map.yaml'),'utf8');
 const server=await runMap(['init',dir,'--yes','--out',out],options);
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 assert.equal(requests.length,1);
 const [{body,path,auth}]=requests;
 assert.equal(path,'/memory/map-draft');
 assert.equal(auth,'Bearer local-fake-token');
 assert.doesNotMatch(body,/VALUE_ONLY|PROVIDER_TOKEN|local-fake-token|README|小組作品|routes\.js|getCourse/);
 assert.equal(JSON.parse(body).truncated,true);
 assert.deepEqual(JSON.parse(body).env,['database']);
 assert(log.some(line=>line.includes(String(Buffer.byteLength(body)))));
 assert(log.some(line=>line.includes('使用規則版')));
 assert.equal(await readFile(join(dir,'hub-map.draft.yaml'),'utf8'),offline);
});

test('member route forwards only the bounded draft task to the shared gateway', async t=>{
 const {createMapDraftGateway}=await import('../../ops/bank-proxy/map-draft.mjs');
 const calls=[];
 const gateway=await listen(t,async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  calls.push({path:req.url,key:req.headers['x-api-key'],body:JSON.parse(raw)});
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({content:[{type:'text',text:'{"description":"用於查詢課程。"}'}]}));
 });
 let active=true;
 const proxy=await listen(t,createBankProxy({
  registry:{lookup:async()=>active?{groupId:'group-a'}:null},
  upstreamUrl:'http://127.0.0.1:1',upstreamKey:'unused',
  mapDraft:createMapDraftGateway({url:gateway,key:'fake-gateway-key'}),
 }));
 const summary={framework:'next',services:[{id:'s1',role:'web',count:1,languages:['typescript'],files:['page.tsx'],functions:['Page']}],connections:[],env:['database'],truncated:false};
 const call=(body,token=true)=>fetch(new URL('/map-draft',proxy),{
  method:'POST',headers:token?{authorization:'Bearer local-fake-token'}:{},body:JSON.stringify(body),
 });
 assert.equal((await call(summary,false)).status,401);
 assert.equal((await call({...summary,padding:'x'.repeat(8193)})).status,413);
 assert.equal((await call({...summary,source:'PRIVATE'})).status,400);
 const response=await call(summary);
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{description:'用於查詢課程。'});
 assert.equal(calls.length,1);
 assert.equal(calls[0].path,'/v1/messages');
 assert.equal(calls[0].key,'fake-gateway-key');
 assert.equal(calls[0].body.model,'hub-llm');
 assert.deepEqual(JSON.parse(calls[0].body.messages[0].content),summary);
 active=false;
 assert.equal((await call(summary)).status,401);
});

test('confirmed gateway copy lands in the annotated YAML while preserving evidence',async t=>{
 const dir=await fixture(t,files);
 let posted=false;
 const endpoint=await listen(t,async(req,res)=>{
  let raw='';
  for await(const chunk of req)raw+=chunk;
  const summary=JSON.parse(raw);
  const web=summary.services.find(s=>s.role==='web').id;
  posted=true;
  res.end(JSON.stringify({
   description:'在網頁上查詢課程。',
   services:{[web]:{name:'課程網頁',description:'呈現課程查詢介面。'}},
  }));
 });
 const log=[];
 const server=await runMap(['init',dir,'--out',join(dir,'site')],{
  hub:{url:endpoint,token:'fake-device'},log:line=>log.push(line),
  confirm:()=>{assert(log.some(line=>line.includes('bytes')));assert.equal(posted,false);return true;},
 });
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 assert.equal(posted,true);
 const notes=await readMapNotes(dir);
 assert.equal(notes.description,'在網頁上查詢課程。');
 assert.equal(notes.services.web.name,'課程網頁');
 assert(notes.connections.some(e=>e.from==='web'&&e.path==='web/page.tsx'));
 assert.match(await readFile(join(dir,'hub-map.yaml'),'utf8'),/課程網頁 # 草稿：請確認/);
});
