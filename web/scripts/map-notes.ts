import {parse} from 'yaml';
import {readSource,regularFile,validPath,pathWithin,repoSlug} from './map-files.ts';

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const string=value=>typeof value==='string'&&value.trim()!==''&&value.length<=2000;
const id=value=>typeof value==='string'&&/^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,100}$/u.test(value);
const projectKeys=['hostGroup','version','project','description','heading','repo','ref','reviewedRevision'];
const objectKeys=['services','modules','symbols','ownership','tableNotes','messageNotes','board'];
const listKeys=['hide','roots','flows','connections','nodes','entrypoints','messageSources'];
const noteFields=['name','title','description','why','input','output','errors','icon'];
const pick=(object,keys)=>Object.fromEntries(keys.filter(key=>string(object?.[key])).map(key=>[key,object[key]]));
const invalid=key=>{throw Error(`hub-map.yaml 的 ${key} 格式無效`);};

export async function readMapNotes(root, mapName = 'hub-map.yaml') {
 if(!await regularFile(root,mapName))return {};
 const text=await readSource(root,mapName);
 if(text===null)throw Error('hub-map.yaml 超過大小限制，或含有禁止讀取的內容');
 return parseMapNotes(text);
}

export function parseMapNotes(text) {
 let notes;
 try{notes=parse(text,{maxAliasCount:0,strict:true,uniqueKeys:true});}
 catch{throw Error('hub-map.yaml 無法解析，請檢查縮排和重複的鍵');}
 if(notes===null)return {};
 if(!record(notes))invalid('文件');
 for(const key of objectKeys)if(Object.hasOwn(notes,key)&&!record(notes[key]))invalid(key);
 for(const key of listKeys)if(Object.hasOwn(notes,key)&&(!Array.isArray(notes[key])||notes[key].length>600))invalid(key);
 for(const key of ['hide','roots'])if(!notes[key]?.every(validPath)&&Object.hasOwn(notes,key))invalid(key);
 for(const key of ['project','description','heading','ref','reviewedRevision'])if(Object.hasOwn(notes,key)&&!string(notes[key]))invalid(key);
 if(notes.repo!==undefined&&!repoSlug(notes.repo))invalid('repo');
 for(const [key,value] of Object.entries<any>(notes.services??{}))if(!id(key)||!record(value)||noteFields.some(field=>Object.hasOwn(value,field)&&!string(value[field])))invalid('services');
 for(const [path,key] of Object.entries(notes.ownership??{}))if(!validPath(path)||!id(key))invalid('ownership');
 if(notes.defaultService!==undefined&&!id(notes.defaultService))invalid('defaultService');
 const flowIds=new Set();
 for(const flow of notes.flows??[]){
  if(!record(flow)||!id(flow.id)||flowIds.has(flow.id)||!string(flow.name)||!Array.isArray(flow.steps)||!flow.steps.length||flow.steps.length>24||
     !flow.steps.every(step=>Array.isArray(step)&&step.length>=2&&step.length<=4&&id(step[0])&&step.slice(1).every(string)))invalid('flows');
  flowIds.add(flow.id);
 }
 return notes;
}

export function ownerFor(path,notes) {
 const match=Object.keys(notes.ownership??{}).filter(prefix=>pathWithin(path,prefix)).sort((a,b)=>b.length-a.length)[0];
 return match?notes.ownership[match]:notes.defaultService??(path.includes('/')?path.split('/')[0]:'root');
}

function displayBoard(raw,known,paths) {
 if(!raw)return {};
 const board=pick(raw,['name','sidebar','why','input','flowDescription','flowDirection']);
 const page=raw.servicePage;
 if(record(page)&&id(page.id)&&!['home','flows'].includes(page.id)&&string(page.name)&&Array.isArray(page.groups)){
  const direct=Array.isArray(page.direct)?page.direct.filter(s=>known.has(s)):[];
  const seen=new Set(direct),groups=[];
  for(const group of page.groups){
   if(!Array.isArray(group)||!string(group[0])||!Array.isArray(group[1]))continue;
   const ids=group[1].filter(s=>known.has(s)&&!seen.has(s)&&seen.add(s));
   if(!ids.length)continue;
   const [label,,layout]=group;
   const validLayout=record(layout)&&['x','y'].every(k=>Number.isFinite(layout[k])&&Math.abs(layout[k])<=10_000)
    &&Number.isInteger(layout.columns)&&layout.columns>=1&&layout.columns<=4;
   groups.push(validLayout?[label,ids,{x:layout.x,y:layout.y,columns:layout.columns,tone:id(layout.tone)?layout.tone:undefined}]:[label,ids]);
  }
  const rest=[...known.keys()].filter(s=>!seen.has(s));
  if(rest.length)groups.push(['其他服務',rest]);
  board.servicePage={id:page.id,name:page.name,description:string(page.description)?page.description:undefined,direct,groups};
 }
 if(Array.isArray(raw.contextNodes)){
  const ids=new Set();
  board.contextNodes=raw.contextNodes.filter(n=>record(n)&&id(n.id)&&!ids.has(n.id)&&string(n.name)&&ids.add(n.id)).map(n=>({
   id:n.id,...pick(n,[...noteFields,'subtitle','pageId']),type:'context',
   ...Object.fromEntries(['x','y','w','h'].filter(k=>Number.isFinite(n[k])&&Math.abs(n[k])<=10_000).map(k=>[k,n[k]])),
   ...(Array.isArray(n.pages)?{pages:n.pages.filter(string)}:{}),
   sources:Array.isArray(n.sources)?n.sources.filter(s=>paths.has(s?.path)&&Number.isInteger(s.line)&&s.line>=1).map(({path,line})=>({path,line})):[],
  }));
  if(Array.isArray(raw.contextEdges))board.contextEdges=raw.contextEdges.filter(e=>Array.isArray(e)&&ids.has(e[0])&&ids.has(e[1])&&string(e[2])).map(e=>e.slice(0,3));
 }
 if(Array.isArray(raw.bounds))board.bounds=raw.bounds.filter(b=>record(b)&&id(b.id)&&string(b.label)&&['x','y','w','h'].every(k=>Number.isFinite(b[k])&&Math.abs(b[k])<=10_000)).map(({id:boundId,label,x,y,w,h,tone})=>({id:boundId,label,x,y,w,h,tone:id(tone)?tone:undefined}));
 if(Array.isArray(raw.shortcuts))board.shortcuts=raw.shortcuts.filter(string);
 if(record(raw.workAliases))board.workAliases=Object.fromEntries(Object.entries(raw.workAliases).filter(([key,value])=>known.has(key)&&id(value)));
 return board;
}

export function applyMapNotes({notes,modules,symbols,texts,connections,entrypoints,warnings}) {
 const evidence=(path,anchor,line?)=>{
  if(!validPath(path)||!texts.has(path))return null;
  const text=texts.get(path);
  if(anchor===undefined&&Number.isInteger(line)&&line>=1&&line<=text.split('\n').length)return {path,line};
  const offset=typeof anchor==='string'?text.indexOf(anchor):0;
  if(offset<0){warnings.push(`註記來源位置已變動：${path}`);return null;}
  return {path,line:text.slice(0,offset).split('\n').length};
 };
 const byService=new Map();
 for(const module of modules){
  const group=byService.get(module.serviceId)??[];
  group.push(module);
  byService.set(module.serviceId,group);
 }
 const services=[];
 for(const serviceId of new Set([...Object.keys(notes.services??{}),...byService.keys()])){
  const note=Object.hasOwn(notes.services??{},serviceId)?notes.services[serviceId]:{};
  const owned=byService.get(serviceId)??[];
  const anchor=evidence(note.path,note.anchor);
  if(!anchor&&!owned.length)continue;
  const name=string(note.name)?note.name:serviceId==='root'?'根目錄':serviceId;
  services.push({id:serviceId,name,description:`${name}包含 ${owned.length} 個檔案，可開啟查看個別模組與原碼。`,...pick(note,noteFields),sources:anchor?[anchor]:owned[0].sources,modules:owned.map(m=>m.path)});
 }
 const known=new Map(services.map(s=>[s.id,s]));
 for(const module of modules){
  const service=known.get(module.serviceId);
  const note=Object.hasOwn(notes.modules??{},module.path)?notes.modules[module.path]:null;
  if(notes.sourceOnly){
   const type={sql:'資料結構與權限設定',compose:'容器部署設定'}[module.language]??'程式或維運零件';
   Object.assign(module,{description:`${service.name}的${type}；請依來源核對細節。`,why:service.why??'支援所屬服務的工作。',input:service.input??'呼叫參數與設定',output:service.output??'處理結果',errors:service.errors??'請以程式中的錯誤處理為準。'});
  }
  Object.assign(module,pick(note,noteFields));
  if(note)module.explanation='human-reviewed';
  for(const symbolId of module.symbolIds){
   const symbol=symbols[symbolId];
   Object.assign(symbol,{
    title:symbol.name,description:`${module.name}中的「${symbol.name}」函式。${notes.sourceOnly?module.description:''}`,
    why:module.why,input:symbol.params.join(', ')||'無明列參數；仍可能讀取所屬模組狀態。',
    output:module.output?`請看原始碼的回傳值及副作用。模組輸出：${module.output}`:undefined,
    errors:module.errors,
   },pick(Object.hasOwn(notes.symbols??{},symbolId)?notes.symbols[symbolId]:null,noteFields));
  }
 }
 const annotated=[];
 for(const note of notes.connections??[]){
  if(!record(note)||!known.has(note.from)||!known.has(note.to)||!string(note.label)||!string(note.protocol))continue;
  const anchor=evidence(note.path,note.anchor,note.line);
  if(anchor)annotated.push({id:`curated-${annotated.length}`,from:note.from,to:note.to,label:note.label,protocol:note.protocol,...pick(note,noteFields),sources:[anchor]});
 }
 const key=e=>JSON.stringify([e.from,e.to]);
 const pairs=new Set(annotated.map(key));
 const merged=[...annotated,...connections.filter(e=>!pairs.has(key(e)))];
 for(const note of notes.entrypoints??[]){
  if(!record(note)||!known.has(note.serviceId)||!string(note.route))continue;
  const anchor=evidence(note.path,note.anchor);
  if(anchor)entrypoints.push({serviceId:note.serviceId,route:note.route,method:note.method,...pick(note,noteFields),...anchor,sources:[anchor],extraction:'human-reviewed source anchor'});
 }
 const messages=[];
 for(const note of notes.messageSources??[]){
  if(!record(note)||!texts.has(note.path))continue;
  const text=texts.get(note.path);
  const declaration=id(note.exportName)&&text.matchAll(/export const (\w+) = Object\.freeze\(\[([^\]]+)\]\)/g);
  const match=declaration&&[...declaration].find(m=>m[1]===note.exportName);
  const names=match?[...match[2].matchAll(/'([^']+)'/g)].map(m=>m[1]):[note.name].filter(string);
  for(const name of names){
   const anchor=evidence(note.path,match?.[0]??note.anchor);
   if(!anchor)continue;
   const [title,description]=Array.isArray(notes.messageNotes?.[name])?notes.messageNotes[name]:[name,name];
   messages.push({id:`message:${name}`,name,title,description,why:'用明確種類讓收件端判斷該怎麼處理，並保留原始紀錄。',output:'保存在訊息來源的原文',...pick(note,['why','input','output','errors']),sources:[anchor]});
  }
 }
 const flows=[],flowSources=[];
 for(const flow of notes.flows??[]){
  if(flow.steps.some(([serviceId])=>!known.has(serviceId))){warnings.push(`流程略過未收錄的服務：${flow.id}`);continue;}
  flows.push({id:flow.id,name:flow.name,description:string(flow.description)?flow.description:'依序探索這個專案的零件。',steps:flow.steps});
  const references=flow.steps.flatMap(([,title])=>{
   const ids=record(flow.sources)&&Object.hasOwn(flow.sources,title)?flow.sources[title]:null;
   const visible=Array.isArray(ids)?ids.slice(0,5).filter(id=>typeof id==='string'&&Object.hasOwn(symbols,id)):[];
   return visible.length?[[title,visible]]:[];
  });
  if(references.length)flowSources.push([flow.id,Object.fromEntries(references)]);
 }
 const paths=new Set(modules.map(m=>m.path));
 return {
  ...pick(notes,projectKeys),
  ...(Array.isArray(notes.nodes)?{nodes:notes.nodes.filter(n=>record(n)&&id(n.id)&&string(n.name)).map(n=>({id:n.id,name:n.name,paths:Array.isArray(n.paths)?n.paths.filter(p=>typeof p==='string'&&validPath(p.replace(/\/$/,''))&&[...paths].some(path=>pathWithin(path,p.replace(/\/$/,'')))):[]}))}:{}),
  board:displayBoard(notes.board,known,paths),services,connections:merged,messages,flows,flowSources:Object.fromEntries(flowSources),
 };
}
