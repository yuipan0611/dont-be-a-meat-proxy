import {posix} from 'node:path';
import {parse} from 'yaml';
import {ownerFor} from './map-notes.ts';
import {readmeSummary} from './scan-architecture.ts';
import {exampleEnvKeys, pathWithin, readSource, validPath} from './map-files.ts';
import {
 connectionKinds, filenames, functionNames, languages, maxSummaryConnections, maxSummaryServices, record,
} from './map-summary.ts';

const roleCopy={
 web:['網頁介面','呈現畫面和資料給使用者，並處理頁面導覽。'],
 api:['請求處理','接收請求並呼叫對應的處理程式。'],
 database:['資料庫','透過資料庫保存與查詢應用程式資料。'],
 cache:['快取服務','保存可重複使用的資料或短期狀態。'],
 worker:['背景工作','執行與主要請求分開的工作。'],
 client:['用戶端','從使用者端發起操作或連線。'],
 config:['設定與部署','定義執行環境、相依元件與啟動方式。'],
 library:['共用程式','提供其他模組重用的程式與資料。'],
 tests:['測試與範例','提供行為驗證與使用範例。'],
 unknown:['專案模組','收錄與這部分功能相關的專案檔案。'],
};
const connectionCopy={
 import:['使用模組','靜態 import','來源檔案引用另一個元件的程式。'],
 http:['發送請求','HTTP','呼叫目標服務的 HTTP 介面。'],
 compose:['啟動相依','Compose depends_on','Compose 將目標列為啟動相依服務。'],
 postgres:['連接資料庫','PostgreSQL','來源使用指向這個服務的 PostgreSQL 連線樣式。'],
 mysql:['連接資料庫','MySQL','來源使用指向這個服務的 MySQL 連線樣式。'],
 redis:['連接快取','Redis','來源使用指向這個服務的 Redis 連線樣式。'],
 mongodb:['連接資料庫','MongoDB','來源使用指向這個服務的 MongoDB 連線樣式。'],
 sqlite:['讀寫資料庫','SQLite','來源透過 SQLite 模組讀寫資料。'],
 route:['切換頁面','網頁導覽','來源頁面含有目的路由的連結。'],
};
const codeLanguages=new Set(['javascript','jsx','typescript','python','go','java','sql']);
const composePath=/(?:^|\/)(?:docker-)?compose(?:[.-][^/]*)?\.ya?ml$/i;
const maxDraftServices=128;
const maxDraftConnections=120;
const validId=/^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,100}$/u;
const datastore=/^(?:postgres(?:ql)?|pgvector|mysql|mariadb|mongo(?:db)?|redis|valkey|memcached|sqlite)(?:[._:-]|$)/i;
const unique=values=>[...new Set(values)];

const roles: [string, RegExp][]=[
 ['web',/^(web|app|ui|front(?:end)?|pages?|photos?|templates?|static|public)$/i],
 ['api',/(?:^|[-_.])(api|back(?:end)?|server|routes?|handlers?|controller|auth|gateway|proxy|validator)$/i],
 ['database',/^(db|database|postgres|pg|mongo|sqlite|models?|migrations?|supabase)$/i],
 ['cache',/^(cache|redis|valkey)$/i],
 ['worker',/(?:^|[-_.])(workers?|jobs?|bot|tasks?|queue|bridge|scheduler)$/i],
 ['client',/^(client|cli|cmd)$/i],
 ['config',/^(ops|deploy|config|infra|docker|scripts|\.github)$/i],
 ['library',/^(lib|libs|pkg|packages|utils|shared|components)$/i],
 ['tests',/^(tests?|fixtures|examples|__tests__)$/i],
];
const roleFor=name=>roles.find(([,pattern])=>pattern.test(name))?.[0]??'unknown';
const cleanText=value=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,' ').trim():undefined;

async function metadata(root,map,hide=[]) {
 const read=path=>hide.some(prefix=>pathWithin(path,prefix))?null:readSource(root,path);
 const readmePath=map.atlas.inventory.find(m=>/^README(?:\.[a-z]+)?$/i.test(m.path))?.path;
 const [pkg,py,go,keys,readme]=await Promise.all([
  read('package.json'),read('pyproject.toml'),read('go.mod'),
  hide.includes('.env.example')?[]:exampleEnvKeys(root),
  readmePath?read(readmePath):Promise.all(['README.md','README.rst','README','README.txt','Readme.md'].map(read)).then(list=>list.find(Boolean)),
 ]);
 let node: Record<string, any>={};
 try{node=JSON.parse(pkg)??{};}catch{}
 // Only use conventional scalar project metadata. The rest is irrelevant to the draft.
 const python=py?.match(/^\[project\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1]??'';
 const toml=key=>new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)`,'m').exec(python)?.[1];
 const dependencies={...node.dependencies,...node.devDependencies};
 const framework=Object.hasOwn(dependencies,'next')?'next':/["']flask\b/i.test(py??'')?'flask':
  /["']django\b/i.test(py??'')?'django':/["']fastapi\b/i.test(py??'')?'fastapi':
  [Boolean(pkg),Boolean(py),Boolean(go)].filter(Boolean).length>1?'mixed':go?'go':py?'python':pkg?'node':'unknown';
 const goName=/^module\s+([^\s]+)/m.exec(go??'')?.[1]?.split('/').at(-1);
 const env=unique(keys.flatMap(key=>/DATABASE|POSTGRES|MYSQL|MONGO|SQLITE|(?:^|_)DB(?:_|$)/.test(key)?['database']:
  /REDIS|VALKEY|CACHE/.test(key)?['cache']:/_(?:API|HTTP|BASE|SERVICE)_?URL$/.test(key)?['http']:[]));
 const readmeInfo=readmeSummary(readme);
 const project=cleanText(readmeInfo.name||node.name||toml('name')||goName||map.project)?.slice(0,120)||'小組專案';
 const description=cleanText(readmeInfo.description||node.description||toml('description'));
 const oneLine=description?.split(/(?<=[。!?！？])\s*|(?<=\.)\s+(?=[A-Z])/)[0]?.slice(0,260);
 return {framework,env,project,oneLine};
}

function containersIn(sources) {
 const containers=[];
 for(const [path,text] of sources){
  if(!composePath.test(path))continue;
  let services;
  try{services=parse(text,{maxAliasCount:0,logLevel:'silent'})?.services;}catch{continue;}
  if(!record(services))continue;
  for(const [name,service] of Object.entries<any>(services)){
   if(!record(service)||!validId.test(name))continue;
   const build=typeof service.build==='string'?service.build:service.build?.context;
   const context=typeof build==='string'?posix.normalize(posix.join(posix.dirname(path),build)):'';
   const depends=Array.isArray(service.depends_on)?service.depends_on:Object.keys(service.depends_on??{});
   const image=typeof service.image==='string'?service.image.split('/').at(-1):'';
   const role=datastore.test(image)?(/redis|valkey|memcached/i.test(image)?'cache':'database'):roleFor(name);
   const line=text.split('\n').findIndex(row=>row.trim().startsWith(name+':'))+1;
   containers.push({name,path,line,context:validPath(context)?context:null,depends,role});
   if(containers.length===maxDraftServices)return containers;
  }
 }
 return containers;
}

function serviceLayout(map,framework,containers,scope) {
 const {modules,imports}=map.atlas;
 const notes={...scope,ownership:Object.create(null)};
 const sources=modules.filter(m=>m.language&&codeLanguages.has(m.language)&&m.symbolIds.length);
 const primary=unique(sources.map(m=>ownerFor(m.path,notes)));
 const rolesById=new Map();
 const grouped=primary.length===1&&primary[0]!=='root';
 if(framework==='next'){
  for(const module of modules){
   const [base,segment,inside]=module.path.replace(/^src\//,'').split('/');
   if(base!=='app'||!inside||!segment)continue;
   const safe=segment.replace(/[^\p{L}\p{N}_.-]/gu,'-');
   const id='app-'+safe;
   if(!validId.test(id))continue;
   const prefix=module.path.startsWith('src/')?'src/app':'app';
   notes.ownership[prefix+'/'+segment]=id;
   const parallel=segment.startsWith('@');
   const title=segment==='@modal'?'彈出頁面':parallel?`平行路由（${segment}）`:`網頁路由（${segment}）`;
   const description=parallel?'以 Next.js 平行路由呈現插槽內容。':`定義 /${segment} 的頁面與路由內容。`;
   rolesById.set(id,['web',title,undefined,description]);
  }
 }else if(grouped){
  // A single source directory may contain several cooperating modules, such as Flask blueprints.
  const connected=new Set(imports.filter(i=>i.to&&i.from!==i.to).flatMap(i=>[i.from,i.to]));
  for(const module of sources.filter(m=>connected.has(m.path)).slice(0,12)){
   const name=posix.basename(module.path,posix.extname(module.path));
   if(name==='__init__'||!validId.test(name))continue;
   const id=primary[0]+'.'+name;
   if(!validId.test(id))continue;
   notes.ownership[module.path]=id;
   rolesById.set(id,[roleFor(name)]);
  }
 }

 const aliases=new Map();
 for(const container of containers){
  // Map root/group-level Compose builds to the source they own. Broad contexts often
  // build several images, so only match a directory containing that service's modules.
  const {context,name}=container;
  const containsSource=prefix=>modules.some(m=>pathWithin(m.path,prefix)&&codeLanguages.has(m.language));
  const match=containsSource(name)?name:
   context&&!['deploy','ops','server'].includes(context)&&containsSource(context)?context:null;
  const id=match?ownerFor(match+'/entry',notes):name;
  aliases.set(name,id);
  if(container.role!=='unknown'||!rolesById.has(id))rolesById.set(id,[container.role,undefined,container.path]);
 }

 const services=new Map();
 for(const module of modules){
  const base=ownerFor(module.path,notes);
  const id=validId.test(base)?base:'root';
  if(base!==id)notes.ownership[module.path]=id;
  if(!services.has(id))services.set(id,{modules:[],path:module.path});
  services.get(id).modules.push(module);
 }
 for(const [id,[role,name,path,description]] of rolesById){
  if(!services.has(id)&&path)services.set(id,{modules:[],path});
  if(services.has(id))Object.assign(services.get(id),{role,name,description});
 }
 if(!services.size)services.set('root',{modules:[]});
 for(const [id,service] of services){
  const role=service.role&&service.role!=='unknown'?service.role:id==='root'&&framework==='go'?'api':roleFor(id.split('.').at(-1));
  const [name,description]=roleCopy[role];
  service.role=role;
  service.name??=id==='root'?(framework==='go'?'Go 專案入口':'專案入口'):`${name}（${id}）`;
  service.description??=description;
 }
 return {notes,services,aliases};
}

function inferConnections(map,sources,containers,framework,layout) {
 const {notes,services,aliases}=layout;
 const owner=path=>ownerFor(path,notes);
 const edges=[],seen=new Set();
 function add(from,to,kind,path,line){
  if(from===to||!services.has(from)||!services.has(to)||!sources.has(path)||!connectionKinds.includes(kind))return;
  const key=JSON.stringify([from,to,kind]);
  if(seen.has(key)||edges.length>=600)return;
  seen.add(key);
  const [label,protocol,description]=connectionCopy[kind];
  edges.push({from,to,kind,label,protocol,description,path,line});
 }
 for(const c of containers){
  for(const dep of c.depends)add(aliases.get(c.name),aliases.get(dep),'compose',c.path,c.line);
 }
 for(const entry of map.atlas.imports){
  if(entry.to)add(owner(entry.from),owner(entry.to),'import',entry.from,entry.line);
 }
 const routes=new Map([...services.keys()].filter(id=>id.startsWith('app-')).map(id=>[id.slice(4),id]));
 for(const [path,text] of sources){
  const from=owner(path);
  const line=match=>text.slice(0,match.index).split('\n').length;
  for(const match of text.matchAll(/(?:\b(?:fetch|axios(?:\.\w+)?|requests\.\w+|httpx\.\w+|http\.(?:Get|Post|NewRequest)|curl)\s*\(\s*(?:["'][A-Z]+["']\s*,\s*)?|\bcurl\s+)["'`](https?:\/\/[^\s"'`]+)/g)){
   const url=tryURL(match[1]);
   if(url)add(from,aliases.get(url.hostname)??url.hostname,'http',path,line(match));
  }
  // Parse only protocol and hostname. Userinfo, database names and query parameters are discarded.
  for(const match of text.matchAll(/\b(postgres(?:ql)?|mysql|mariadb|redis|rediss|mongodb(?:\+srv)?):\/\/[^\s"'<>}`]+/gi)){
   const url=tryURL(match[0]);
   if(!url)continue;
   const protocol=match[1].toLowerCase();
   const kind=protocol.startsWith('postgres')?'postgres':protocol.startsWith('mongo')?'mongodb':protocol.startsWith('redis')?'redis':'mysql';
   add(from,aliases.get(url.hostname)??url.hostname,kind,path,line(match));
  }
  if(framework==='next'&&map.atlas.imports.some(i=>i.from===path&&i.specifier==='next/link')){
   for(const match of text.matchAll(/\bhref=\{?["'`]\/([\w-]+)(?=[/"'`])/g))add(from,routes.get(match[1]),'route',path,line(match));
  }
  if(/\b(?:sqlite3\.connect|sql\.Open\(\s*"(?:sqlite|sqlite3)")/.test(text)&&codeLanguages.has(map.atlas.modules.find(m=>m.path===path)?.language)){
   const id='sqlite';
   if(!services.has(id))services.set(id,{role:'database',name:'SQLite 資料庫',description:'將資料保存在應用程式使用的本機資料庫。',path,modules:[]});
   add(from,id,'sqlite',path,line(/\b(?:sqlite3\.connect|sql\.Open)/.exec(text)));
  }
  if(path.endsWith('.go')&&/\bhttp\.ListenAndServe(?:TLS)?\s*\(/.test(text)){
   const id='http-client';
   if(!services.has(id))services.set(id,{role:'client',name:'HTTP 用戶端',description:'從瀏覽器或其他程式向伺服器發送請求。',path,modules:[]});
   const handler=/\bhttp\.Handle(?:Func)?\s*\(/.exec(text);
   add(id,from,'http',path,handler?line(handler):1);
  }
 }
 return edges;
}

function tryURL(value){try{return new URL(value);}catch{return null;}}

function prioritize(edges) {
 const priority=kind=>['http','route'].includes(kind)?2:['import','compose'].includes(kind)?0:1;
 return [...edges].sort((a,b)=>priority(b.kind)-priority(a.kind));
}

function draftFlows(services,edges) {
 const flows=[],visited=new Set();
 const moduleCount=id=>services.get(id).modules.length;
 const step=(id,detail?)=>[id,services.get(id).name,detail??services.get(id).description];
 const add=(id,name,description,steps)=>flows.push({id,name,description,steps});
 for(const edge of edges){
  const key=[edge.from,edge.to].sort().join('/');
  if(visited.has(key)||flows.length>=2)continue;
  visited.add(key);
  const next=edges.find(e=>e.from===edge.to&&e.to!==edge.from);
  const steps=[step(edge.from,edge.description),step(edge.to,next?.description)];
  if(next)steps.push(step(next.to));
  add(`trace-${flows.length+1}`,`${services.get(edge.from).name} → ${services.get(edge.to).name}（${edge.label}）`,edge.description,steps);
 }
 const ids=[...services.keys()].sort((a,b)=>moduleCount(b)-moduleCount(a));
 const owner=ids.find(id=>services.get(id).modules.some(m=>m.symbolIds.length))??ids[0];
 const active=services.get(owner).modules.filter(m=>m.symbolIds.length).slice(0,2);
 if(!active.length)add('read-source','找出專案入口','先讀入口，再從目錄核對附近的程式與說明。',[step(owner)]);
 else add('read-source','從入口閱讀程式','從有具名宣告的檔案閱讀所屬元件。',active.map(m=>[owner,`閱讀 ${m.name}`,`查看 ${m.path} 的函式與用途。`]));
 if(flows.length===1){
  const next=ids.find(id=>id!==owner)??owner;
  add('review-project','核對組件與設定','查看這部分的設定和來源，核對推測的用途。',[step(next)]);
 }
 return flows;
}

export async function inferDraft(root,map,sources,scope) {
 const facts=await metadata(root,map,scope.hide);
 const containers=containersIn(sources);
 const layout=serviceLayout(map,facts.framework,containers,scope);
 const {notes,services}=layout;
 const detected=inferConnections(map,sources,containers,facts.framework,layout);
 const preferred=prioritize(detected);
 const flows=draftFlows(services,preferred);
 const selected=new Set(unique([...flows.flatMap(flow=>flow.steps.map(step=>step[0])),
  ...preferred.flatMap(edge=>[edge.from,edge.to]),...services.keys()]).slice(0,maxDraftServices));
 const edges=preferred.filter(e=>selected.has(e.from)&&selected.has(e.to)).slice(0,maxDraftConnections);
 const truncated=selected.size<services.size||edges.length<detected.length||containers.length===maxDraftServices;
 const knownPurpose={
  next:'使用 Next.js 組織頁面、介面元件與路由。',
  flask:'使用 Flask 組織網頁請求與應用程式模組。',
  django:'使用 Django 組織網頁請求與資料模型。',
  fastapi:'使用 FastAPI 提供應用程式介面。',
 };
 const oneLine=/\p{Script=Han}/u.test(facts.oneLine??'')?facts.oneLine:knownPurpose[facts.framework]??
  (facts.framework==='go'&&edges.some(edge=>edge.from==='http-client')?'使用 Go 處理 HTTP 請求並回傳路由結果。':facts.oneLine);
 const envNote=facts.env.includes('database')?' 範例設定包含資料庫連線項目。':'';
 return {
  draft:{
   project:facts.project,
   description:oneLine??`從 ${services.size} 個元件了解 ${facts.project} 的入口、資料與設定。${envNote}`,
   ...notes,
   services:Object.fromEntries([...services].filter(([id])=>selected.has(id)).map(([id,s])=>[id,{name:s.name,description:s.description,...(!s.modules.length&&sources.has(s.path)?{path:s.path}:{})}])),
   connections:edges.map(({kind,...edge})=>edge),
   flows,
  },
  ...makeSummary(map,facts,new Map([...services].filter(([id])=>selected.has(id))),edges,truncated),
 };
}

function makeSummary(map,facts,services,edges,truncated) {
 const ranked=unique([...edges.flatMap(e=>[e.from,e.to]),...services.keys()]);
 const ids=ranked.slice(0,maxSummaryServices);
 const aliases=new Map(ids.map((id,index)=>[id,`s${index+1}`]));
 const connections=edges.filter(e=>aliases.has(e.from)&&aliases.has(e.to)).map(e=>[aliases.get(e.from),aliases.get(e.to),e.kind]);
 const summary={
  framework:facts.framework,
  services:ids.map(id=>{
   const {role,modules}=services.get(id);
   return {id:aliases.get(id),role,count:modules.length,
    languages:unique(modules.map(m=>m.language)).filter(value=>languages.includes(value as string)).slice(0,4),
    files:unique(modules.map(m=>m.name)).filter(value=>filenames.includes(value as string)).slice(0,3),
    functions:unique(modules.flatMap(m=>m.symbolIds.map(id=>map.symbols[id].name))).filter(value=>functionNames.includes(value as string)).slice(0,3)};
  }),
  connections:connections.slice(0,maxSummaryConnections),
  env:facts.env,
  truncated:truncated||ranked.length>ids.length||edges.length>maxSummaryConnections||map.atlas.coverage.warnings.some(message=>message.includes('掃描上限')),
 };
 return {summary,aliases};
}
