// Shared between the CLI and the member endpoint. Every transmitted string comes from these lists
// or is a generated service ID. Repository text, arbitrary identifiers and values stay local.
export const summaryBytes=8192;
export const maxSummaryServices=16;
export const maxSummaryConnections=28;
export const roles=['web','api','database','cache','worker','client','config','library','tests','unknown'];
export const languages=['javascript','jsx','typescript','python','go','java','sql','html','compose','shell','css'];
export const filenames=['main.go','server.go','main.py','app.py','db.py','routes.py','__init__.py','page.tsx','page.js','route.ts','layout.tsx','index.js','main.mjs','server.js'];
export const functionNames=['main','Page','Layout','create_app','init_app','get_db','GET','POST','handler','serve','start','run','index','version','greet'];
export const envKinds=['database','cache','http'];
export const frameworks=['next','flask','django','fastapi','node','python','go','mixed','unknown'];
export const connectionKinds=['import','http','compose','postgres','mysql','redis','mongodb','sqlite','route'];

export const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const exact=(value,keys)=>record(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const list=(items,max,valid)=>Array.isArray(items)&&items.length<=max&&items.every(valid);
const members=(items,max,allowed)=>list(items,max,item=>allowed.includes(item));
export function validMapSummary(value) {
 if(!exact(value,['framework','services','connections','env','truncated'])||
    !frameworks.includes(value.framework)||typeof value.truncated!=='boolean'||!members(value.env,3,envKinds))return false;
 if(!list(value.services,maxSummaryServices,(service,index)=>exact(service,['id','role','count','languages','files','functions'])&&
    service.id===`s${index+1}`&&roles.includes(service.role)&&Number.isSafeInteger(service.count)&&service.count>=0&&service.count<=600&&
    members(service.languages,4,languages)&&members(service.files,3,filenames)&&members(service.functions,3,functionNames)))return false;
 const ids=new Set(value.services.map(service=>service.id));
 return list(value.connections,maxSummaryConnections,edge=>Array.isArray(edge)&&edge.length===3&&edge[0]!==edge[1]&&
  ids.has(edge[0])&&ids.has(edge[1])&&connectionKinds.includes(edge[2]));
}

export async function readBoundedJSON(stream, maxBytes) {
 const chunks=[];
 let bytes=0;
 for await(const chunk of (stream.iterator?.({destroyOnReturn:false})??stream)){
  bytes+=chunk.length;
  if(bytes>maxBytes)throw Object.assign(Error('JSON exceeds size limit'),{status:413});
  chunks.push(chunk);
 }
 return JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
}
