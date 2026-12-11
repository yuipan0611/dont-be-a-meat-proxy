import {link,lstat,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {Document,isMap,isScalar,isSeq} from 'yaml';
import {isInside,limits,safeSourceText} from './map-files.ts';
import {readMapNotes,parseMapNotes} from './map-notes.ts';
import {inferDraft} from './map-inference.ts';
import {readBoundedJSON,record,summaryBytes,validMapSummary} from './map-summary.mjs';
import {scanArchitecture} from './scan-architecture.ts';

const annotation=' 草稿：請確認';
const mapFile='hub-map.yaml';
const draftFile='hub-map.draft.yaml';
const exists=path=>lstat(path).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});

function serialize(draft) {
 const doc=new Document(draft);
 function mark(node){
  if(isMap(node)){
   for(const pair of node.items){
    if(isScalar(pair.value))pair.value.comment=annotation;
    else (pair.value as {commentBefore?: string}).commentBefore=annotation;
    mark(pair.value);
   }
  }
  if(isSeq(node))for(const item of node.items){
   if(isScalar(item))item.comment=annotation;
   mark(item);
  }
 }
 doc.commentBefore=annotation;
 mark(doc.contents);
 const text=doc.toString({lineWidth:0});
 if(Buffer.byteLength(text)>limits.fileBytes||!safeSourceText(text))throw Error('草稿超過白板大小限制或含有疑似敏感內容');
 parseMapNotes(text);
 return text;
}

async function confirmTTY(question) {
 if(!process.stdin.isTTY||!process.stdout.isTTY)return false;
 const prompt=createInterface({input:process.stdin,output:process.stdout});
 try{return /^(y|yes)$/i.test((await prompt.question(question)).trim());}
 finally{prompt.close();}
}

const chineseText=(value,max)=>typeof value==='string'&&value.length<=max&&
 /\p{Script=Han}/u.test(value)&&!/[\x00-\x1f\x7f]/.test(value)&&safeSourceText(value);
function applyCopy(draft,aliases,copy) {
 if(!record(copy)||!Object.keys(copy).length||Object.keys(copy).some(k=>!['description','services'].includes(k)))throw Error('invalid draft copy');
 const services=structuredClone(draft.services);
 if(Object.hasOwn(copy,'description')&&!chineseText(copy.description,260))throw Error('invalid project description');
 if(Object.hasOwn(copy,'services')){
  if(!record(copy.services)||!Object.keys(copy.services).length)throw Error('invalid service copy');
  const serviceIds=new Map([...aliases].map(([id,alias])=>[alias,id]));
  for(const [alias,value] of Object.entries(copy.services)){
   const id=serviceIds.get(alias);
   if(!id||!record(value)||!Object.keys(value).length||Object.keys(value).some(k=>!['name','description'].includes(k))||
      Object.entries(value).some(([key,text])=>!chineseText(text,key==='name'?100:400)))throw Error('invalid service copy');
   Object.assign(services[id],value);
  }
 }
 return {...draft,description:copy.description??draft.description,services};
}

async function getCopy(hub,body) {
 const url=new URL('/memory/map-draft',hub.url);
 if(url.username||url.password||!(url.protocol==='https:'||(url.protocol==='http:'&&url.hostname==='127.0.0.1')))throw Error('invalid hub URL');
 const response=await fetch(url,{
  method:'POST',headers:{authorization:`Bearer ${hub.token}`,'content-type':'application/json'},
  body,redirect:'error',signal:AbortSignal.timeout(135_000),
 });
 if(!response.ok){await response.body?.cancel();throw Error('gateway unavailable');}
 return readBoundedJSON(response.body,32*1024);
}

export type InitOptions = {
 output?: string, offline?: boolean, yes?: boolean, hub?: {url: string | URL, token: string},
 log?: (line: string) => void, confirm?: (question: string) => boolean | Promise<boolean>,
};

export async function initMap(repository,{output,offline,yes,hub,log=console.log,confirm=confirmTTY}: InitOptions={}) {
 const root=await realpath(resolve(repository));
 const file=(await exists(join(root,mapFile)))?draftFile:mapFile;
 const destination=join(root,file);
 if(await exists(destination))throw Error(`${file} 已存在。請先移動既有草稿或繼續編輯它。`);
 // Honor author-defined visibility in the comparison preview. Regenerate all descriptive fields.
 let previous: Record<string, any>={};
 if(file===draftFile){
  try{previous=await readMapNotes(root);}
  catch(error){
   if(!error.message.startsWith('hub-map.yaml'))throw error;
   log('既有 hub-map.yaml 無法解析，草稿使用預設掃描範圍。');
  }
 }
 const {hide,roots,sourceOnly}=previous;
 const scope={...(hide?.length?{hide}:{}),...(roots?.length?{roots}:{}),...(sourceOnly?{sourceOnly}: {})};
 const sources=new Map();
 const skip=isInside(root,output)&&root!==output?[output.slice(root.length+1).replaceAll('\\','/')]:[];
 const map=await scanArchitecture(root,{notesOverride:scope,skip,onSource:(path,text)=>sources.set(path,text)});
 const {draft,summary,aliases}=await inferDraft(root,map,sources,scope);
 let text=serialize(draft);

 if(!offline&&hub?.token){
  const body=JSON.stringify(summary);
  const bytes=Buffer.byteLength(body);
  if(!validMapSummary(summary)||bytes>summaryBytes)throw Error('草稿摘要超過傳送限制');
  log(`Hub LLM 摘要 ${bytes} bytes，含元件類型、連線、數量及少量通用檔名與函式名。${summary.truncated?'（已截斷）':''}`);
  if(yes||await confirm('送到 Hub 共用 gateway 補寫繁中說明？[y/N] ')){
   try{text=serialize(applyCopy(draft,aliases,await getCopy(hub,body)));}
   catch{log('Hub LLM 未回傳有效草稿，使用規則版。');}
  }else log('未確認傳送，使用規則版。');
 }else log('使用規則版。');

 // Publish a complete file with an atomic no-clobber link, including during concurrent init calls.
 const scratch=await mkdtemp(join(root,'.hub-map-draft-'));
 try{
  const temporary=join(scratch,'draft.yaml');
  await writeFile(temporary,text,{flag:'wx',mode:0o600});
  try{await link(temporary,destination);}
  catch(error){if(error.code==='EEXIST')throw Error(`${file} 已存在。請先移動既有草稿或繼續編輯它。`);throw error;}
 }finally{await rm(scratch,{recursive:true,force:true});}
 log(`已寫入 ${file}，請確認註記的內容。`);
 return file;
}
