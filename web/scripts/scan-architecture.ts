import {readFile,realpath} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {basename,extname,posix,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from 'acorn';
import {parse as parseExtended} from '@babel/parser';
import type {ParserPlugin} from '@babel/parser';
import {discoverFiles,readSource,limits,pathWithin,repoSlug} from './map-files.ts';
import {readMapNotes,applyMapNotes,ownerFor} from './map-notes.ts';

const sha=s=>createHash('sha256').update(s).digest('hex');
const lineAt=(text,offset)=>text.slice(0,offset).split('\n').length;
export function extractJavaScript(text,path,{extended=false}={}){
 const extension=extname(path);
 const typed=['.ts','.tsx','.mts','.cts'].includes(extension);
 const plugins: ParserPlugin[]=['estree',...(typed?['typescript']:[]) as ParserPlugin[],...(['.jsx','.tsx','.js'].includes(extension)?['jsx']:[]) as ParserPlugin[]];
 const ast=(typed||extension==='.jsx'||extended)
   ? parseExtended(text,{plugins,sourceType:'unambiguous'}).program
   : parse(text,{ecmaVersion:'latest',sourceType:'module',locations:true,allowHashBang:true});
 const symbols={},imports=[],calls=[],fileHash=sha(text);
 const extraction=typed||extension==='.jsx'||extended?'Babel AST':'acorn AST';
 function walk(node,scope=[],parent=null){
  if(!node||typeof node!=='object')return;
  let name=null;
  if(node.type==='FunctionDeclaration')name=node.id?.name??(parent?.type==='ExportDefaultDeclaration'?posix.basename(path,extension):null);
  if(['FunctionExpression','ArrowFunctionExpression'].includes(node.type)){
   if(parent?.type==='ExportDefaultDeclaration')name=node.id?.name??posix.basename(path,extension);
   if(parent?.type==='VariableDeclarator')name=parent.id?.type==='Identifier'?parent.id.name:null;
   if(['Property','MethodDefinition','PropertyDefinition'].includes(parent?.type)&&!parent.computed)name=parent.key?.name??parent.key?.value;
   if(parent?.type==='AssignmentExpression'&&parent.left.type==='Identifier')name=parent.left.name;
  }
  let next=scope;
  if(['ClassDeclaration','ClassExpression'].includes(node.type)&&node.id?.name)next=[...scope,node.id.name];
  if(name){
   next=[...scope,name];let full=next.join('.'),id=`${path}#${full}`;
   // Distinct block-local functions may share a name. Preserve exact ranges with a line suffix.
   if(symbols[id]){full+=`@${node.loc.start.line}`;id=`${path}#${full}`;}
   if(symbols[id])id+=`:${node.loc.start.column}`;
   symbols[id]={id,name:full,path,startLine:node.loc.start.line,endLine:node.loc.end.line,params:node.params.map(p=>text.slice(p.start,p.end)),code:text.slice(node.start,node.end),fileHash,language:typed?'typescript':'javascript',extraction};
  }
  if(typeof node.source?.value==='string'&&['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration','ImportExpression'].includes(node.type))imports.push({path,specifier:node.source.value,line:node.loc.start.line});
  if(node.type==='CallExpression'&&node.callee.name==='require'&&typeof node.arguments[0]?.value==='string')imports.push({path,specifier:node.arguments[0].value,line:node.loc.start.line});
  if(node.type==='CallExpression'&&node.callee.type==='Identifier')calls.push({path,from:scope.join('.'),callee:node.callee.name,line:node.loc.start.line});
  for(const [key,value]of Object.entries<any>(node))if(!['loc','start','end'].includes(key)){
   if(key==='parent')continue;
   if(Array.isArray(value)){for(const child of value)if(child?.type)walk(child,next,node);}
   else if(value?.type)walk(value,next,node);
  }
 }
 walk(ast);return {symbols,imports,calls};
}

export function extractGo(text,path){
 // Preserve offsets while masking comments and all Go string forms. This is not a Go AST.
 const masked=text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|`[^`]*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,s=>s.replace(/[^\n]/g,' '));
 const found={};
 for(const match of masked.matchAll(/^func\s+(?:\(([^\n]*?)\)\s+)?([A-Za-z_]\w*)\s*\(/gm)){
  const start=match.index,open=masked.indexOf('{',start);if(open<0)continue;
  let depth=1,end=open+1;while(end<masked.length&&depth){if(masked[end]==='{')depth++;if(masked[end]==='}')depth--;end++;}
  if(depth)throw Error(`unclosed Go function ${path}:${lineAt(text,start)}`);
  const receiver=match[1]?.trim().split(/\s+/).at(-1)?.replace(/^\*/,'');
  const name=receiver?`${receiver}.${match[2]}`:match[2],id=`${path}#${name}`;
  const signature=text.slice(start,open).trim();
  found[id]={id,name,path,startLine:lineAt(text,start),endLine:lineAt(text,end-1),params:[signature],code:text.slice(start,end),fileHash:sha(text),language:'go',extraction:'lexical declaration and balanced braces (not AST)'};
 }
 return found;
}

export function extractTables(text,path,purposes={}){
 return [...text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:(\w+)\.)?(\w+)\s*\(/gi)].map(m=>{
  let depth=1,end=m.index+m[0].length;while(end<text.length&&depth){if(text[end]==='(')depth++;if(text[end]===')')depth--;end++;}
  const schema=m[1]??'public',name=m[2],body=text.slice(m.index+m[0].length,end-1);
  const comment=new RegExp(`comment\\s+on\\s+table\\s+(?:${schema}\\.)?${name}\\s+is\\s+'((?:''|[^'])*)'`,'i').exec(text)?.[1]?.replaceAll("''", "'");
  const columns=[...body.matchAll(/^\s*(\w+)\s+([\w]+(?:\[\])?)/gm)].filter(c=>!['constraint','primary','unique','check','foreign'].includes(c[1].toLowerCase())).map(c=>({name:c[1],type:c[2],line:lineAt(text,m.index+m[0].length+c.index)}));
  return {id:`${schema}.${name}`,schema,name,path,line:lineAt(text,m.index),description:purposes[name]??comment??`保存 ${name} 的資料列；欄位由 migration 擷取。`,why:comment??'讓服務狀態可以保存並在下次啟動時繼續使用。',input:`SQL INSERT／UPDATE 的欄位：${columns.map(c=>c.name).join('、')}`,output:'限定權限與查詢條件的資料列。',errors:'型別、關聯或權限不符合時資料庫拒絕；交易失敗不代表已保存。',columns,sources:[{path,line:lineAt(text,m.index)}],extraction:'CREATE TABLE / COMMENT ON TABLE syntax scan; not a live schema'};
 });
}

export function extractCompose(text,path){
 const lines=text.split('\n'),containers=[];let inside=false,current=null;
 lines.forEach((line,i)=>{
  if(/^services:\s*(?:#.*)?$/.test(line)){inside=true;return;}
  if(inside&&/^\S/.test(line)&&!line.startsWith('#')){inside=false;current=null;}
  const service=inside&&line.match(/^  ([\w-]+):\s*(?:#.*)?$/);
  if(service){current={id:`${path}#${service[1]}`,name:service[1],path,line:i+1,properties:[],sources:[{path,line:i+1}],extraction:'Compose indentation syntax scan; overlays are not merged'};containers.push(current);return;}
  const property=current&&line.match(/^    (image|build|command|ports|networks|depends_on|working_dir):\s*(.*)$/);
  if(property)current.properties.push({name:property[1],value:property[2].split(/\s+#/)[0],line:i+1});
 });
 return containers;
}

const languageTypes={
 '.mjs':'javascript','.cjs':'javascript','.js':'javascript','.jsx':'jsx',
 '.ts':'typescript','.tsx':'typescript','.mts':'typescript','.cts':'typescript',
 '.py':'python','.go':'go','.java':'java','.css':'css','.sql':'sql',
 '.yaml':'compose','.yml':'compose','.caddy':'caddy','.routes':'caddy','.sh':'shell',
 '.service':'configuration','.timer':'configuration','.path':'configuration',
 '.html':'html','.jinja':'html','.jinja2':'html','.j2':'html',
};
const language=path=>languageTypes[extname(path).toLowerCase()]??(/(?:^|\/)Dockerfile$/.test(path)?'dockerfile':null);
const isTest=path=>/(^|\/)(tests?|fixtures|__tests__)(\/|$)|(?:_test\.go|\.test\.[cm]?[jt]sx?)$/.test(path);
const isReadme=path=>/^README(?:\.[a-z]+)?$/i.test(path);
const shaRef=/^[a-f0-9]{40}$/;
const pythonSource=await readFile(new URL('./python-symbols.py',import.meta.url),'utf8');

function lexicalSymbol(text,path,name,start,end,language) {
 const id=`${path}#${name}`;
 return {id,name,path,startLine:lineAt(text,start),endLine:lineAt(text,end-1),params:[],code:text.slice(start,end),fileHash:sha(text),language,extraction:'lexical declaration scanner (not AST)'};
}

export function extractJava(text,path) {
 const mask=text.replace(/"""[\s\S]*?"""|\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,s=>s.replace(/[^\n]/g,' '));
 const className=/\b(?:class|record|interface|enum)\s+(\w+)/.exec(mask)?.[1]??posix.basename(path,'.java');
 const symbols={};
 for(const match of mask.matchAll(/(?:^|[;{}])([^;{}\n]*?(\b[A-Za-z_$][\w$]*)\s*\([^;{}]*?\)\s*(?:throws\s+[^{};]+)?\s*)\{/gm)){
  const method=match[2],decl=match[1].trim();
  if(/^(?:if|while|switch|for|try|catch|synchronized|new|return|throw)\b/.test(decl)||/[.=]/.test(decl.split('(')[0]))continue;
  if(method!==className&&!/\s/.test(decl.split('(')[0].trim()))continue;
  const start=match.index+match[0].indexOf(decl),open=match.index+match[0].length-1;
  let depth=1,end=open+1;
  while(end<mask.length&&depth){if(mask[end]==='{')depth++;if(mask[end]==='}')depth--;end++;}
  if(depth)continue;
  let name=`${className}.${method}`;
  if(symbols[`${path}#${name}`])name+=`@${lineAt(text,start)}:${start}`;
  const symbol=lexicalSymbol(text,path,name,start,end,'java');
  symbols[symbol.id]=symbol;
 }
 const imports=[...mask.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;/gm)].map(m=>({path,specifier:m[1].replace(/\.$/,''),line:lineAt(text,m.index)}));
 const packageName=/^\s*package\s+([\w.]+)\s*;/m.exec(mask)?.[1];
 return {symbols,imports,classKey:packageName?`${packageName}.${className}`:className};
}

function extractPython(text,path) {
 const commands: [string, string[]][]=process.platform==='win32'?[['python3',[]],['py',['-3']],['python',[]]]:[['python3',[]]];
 let result;
 for(const [cmd,args] of commands){
  try{
   result=JSON.parse(execFileSync(cmd,[...args,'-I','-S','-c',pythonSource],{input:text,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:2500,maxBuffer:4*1024*1024}));
   break;
  }catch(error){if(error.code!=='ENOENT')throw error;}
 }
 if(!result)throw Error('Python 3 unavailable');
 const symbols={};
 for(const value of result.symbols){
  let name=value.name;
  if(symbols[`${path}#${name}`])name+=`@${value.startLine}`;
  const id=`${path}#${name}`;
  symbols[id]={...value,id,name,path,fileHash:sha(text),language:'python',extraction:'Python ast (source inspected without execution)'};
 }
 return {symbols,imports:result.imports.map(item=>({path,...item}))};
}

function extractGoImports(text,path) {
 const commentless=text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm,s=>s.replace(/[^\n]/g,' '));
 return [...commentless.matchAll(/^\s*import\s*(?:\(([^)]*)\)|([^\n]+))/gm)].flatMap(m=>
  [...(m[1]??m[2]).matchAll(/"([^"\n]+)"/g)].map(quote=>({path,specifier:quote[1],line:lineAt(text,m.index+m[0].indexOf(quote[0]))})));
}

function resolveImports(imports,modules,javaClasses,goModule) {
 const paths=new Set(modules.map(m=>m.path)),atDirectory=new Map();
 for(const module of modules){
  if(module.language==='go'&&!atDirectory.has(posix.dirname(module.path)))atDirectory.set(posix.dirname(module.path),module.path);
 }
 function first(candidates){return candidates.find(path=>paths.has(path));}
 function forJS(stem){
  const suffixes=['.js','.jsx','.mjs','.cjs','.ts','.tsx','.mts','.cts','.json'];
  const without=stem.replace(/\.[cm]?jsx?$/,'');
  return first([stem,...suffixes.flatMap(suffix=>[without+suffix,posix.join(stem,'index'+suffix)])]);
 }
 function forPython(item){
  const prefix=/^\.+/.exec(item.specifier)?.[0].length??0;
  const name=item.specifier.slice(prefix).replaceAll('.','/');
  const base=prefix?posix.join(posix.dirname(item.path),...Array(prefix-1).fill('..')):'';
  const stems=prefix?[posix.join(base,name)]:[name,'src/'+name,posix.join(posix.dirname(item.path),name)];
  return first(stems.flatMap(stem=>[
   ...(item.member?[posix.join(stem,item.member+'.py'),posix.join(stem,item.member,'__init__.py')]:[]),
   stem+'.py',posix.join(stem,'__init__.py'),
  ]));
 }
 return imports.map(item=>{
  const {path,specifier}=item,lang=language(path),dir=posix.dirname(path);
  let to;
  if(lang==='python')to=forPython(item);
  else if(lang==='java')to=javaClasses.get(specifier)??javaClasses.get(specifier.split('.').slice(0,-1).join('.'));
  else if(lang==='go'&&goModule&&(specifier===goModule||specifier.startsWith(goModule+'/')))to=atDirectory.get(specifier.slice(goModule.length+1)||'.');
  else if(['javascript','jsx','typescript'].includes(lang)){
   if(specifier.startsWith('.'))to=forJS(posix.normalize(posix.join(dir,specifier)));
   if(specifier.startsWith('@/'))to=forJS(specifier.slice(2))??forJS('src/'+specifier.slice(2));
  }
  return {from:path,line:item.line,...(to?{to,target:to,specifier}:{external:true,specifier})};
 });
}

function inferredConnections(imports,modules){
 const owners=new Map(modules.map(m=>[m.path,m.serviceId])),pairs=new Map();
 for(const item of imports){
  const from=owners.get(item.from),to=owners.get(item.to);
  const pair=JSON.stringify([from,to]);
  if(!from||!to||from===to||pairs.has(pair))continue;
  pairs.set(pair,{id:`dependency-${pairs.size}`,from,to,label:'來源依賴',protocol:'靜態 import',description:`${item.from} 使用 ${item.to}。`,sources:[{path:item.from,line:item.line}]});
 }
 return [...pairs.values()];
}

function inferredFlows(services,connections,modules,imports) {
 const byId=new Map<string, any>(services.map(s=>[s.id,s]));
 const outbound=new Map();
 for(const edge of connections)if(!outbound.has(edge.from))outbound.set(edge.from,edge);
 const first=connections[0];
 if(first){
  const steps=[],seen=new Set();
  let sid=first.from;
  while(sid&&!seen.has(sid)&&steps.length<6){
   seen.add(sid);
   const service=byId.get(sid),edge=outbound.get(sid);
   steps.push([sid,service.name,edge?.description??service.description,edge?.protocol??'來源檔案']);
   sid=edge?.to;
  }
  return [{id:'dependencies',name:'沿著來源依賴閱讀',description:'依序查看掃描到的模組關係。',steps}];
 }
 const fileMap=new Map(modules.map(m=>[m.path,m]));
 const link=imports.find(i=>i.to&&i.to!==i.from);
 const ordered=(link?[fileMap.get(link.from),fileMap.get(link.to)]:modules).filter(Boolean).slice(0,4);
 if(!ordered.length)return [];
 return [{id:'read-source',name:'從模組開始閱讀',description:'依序查看這些檔案的用途與來源。',steps:ordered.map(m=>[m.serviceId,m.name,m.description,m.path])}];
}

export function readmeSummary(text) {
 if(!text)return {};
 const lines=text.split(/\r?\n/);
 const heading=lines.findIndex((line,i)=>/^#\s+\S/.test(line)||(line.trim()&&/^[=~*-]{3,}$/.test(lines[i+1]??'')));
 const name=heading<0?null:lines[heading].replace(/^#\s+/,'').trim();
 const copy=lines.slice(heading+1);
 const start=copy.findIndex(line=>/^[\p{L}\p{N}]/u.test(line.trim()));
 const end=copy.findIndex((line,i)=>i>start&&!line.trim());
 const description=start<0?null:copy.slice(start,end<0?undefined:end).map(s=>s.trim()).join(' ').replace(/\`([^\`]+)\`_/g,'$1');
 return {name:name?.slice(0,120),description:description?.slice(0,300)};
}

export type ScanOptions = {
 repo?: string, revision?: string, skip?: string[], sourceRevision?: string, notesFile?: string,
 notesOverride?: any, onSource?: (path: string, text: string) => void,
};

export async function scanArchitecture(path,{repo,revision,skip=[],sourceRevision,notesFile,notesOverride,onSource}: ScanOptions={}) {
 const repository=await realpath(resolve(path));
 const notes=notesOverride??await readMapNotes(repository,notesFile);
 const {roots=[],hide=[]}=notes;
 const exclusions=[...hide,...skip];
 const inventory=await discoverFiles(repository,{roots,hide:exclusions});
 const [readme,goMod]=await Promise.all([
  inventory.files.find(isReadme),
  inventory.files.includes('go.mod')?'go.mod':null,
 ].map(file=>file&&readSource(repository,file)));
 const summary=readmeSummary(readme);
 const goModule=/^module\s+([^\s]+)/m.exec(goMod??'')?.[1];
 const symbols=Object.create(null),sources=Object.create(null),modules=[],imports=[],calls=[],tables=[],containers=[],entrypoints=[],warnings=[],files=[];
 const texts=new Map(),javaClasses=new Map();
 let sourceBytes=0,snippetBytes=0,symbolCount=0,bounded=false;
 for(const path of inventory.files){
  if(['hub-map.yaml','hub-map.draft.yaml'].includes(path))continue;
  const lang=language(path),test=isTest(path),eligible=Boolean(lang)&&!test;
  const serviceId=ownerFor(path,notes);
  const row: Record<string, any>={path,language:lang??'file',category:test?'test-or-fixture':eligible?'source-or-deployment':'documentation-or-manifest',serviceId};
  files.push(row);
  if(notes.sourceOnly&&!eligible)continue;
  const name=posix.basename(path);
  const module: Record<string, any>={id:`module:${path}`,path,serviceId,name,description:eligible?`開啟 ${path} 查看這個模組的來源與具名宣告。`:`瀏覽專案中的 ${path}。`,sources:[{path,line:1}],symbolIds:[],language:row.language};
  modules.push(module);
  if(!eligible)continue;
  if(sourceBytes>=limits.sourceBytes){bounded=true;continue;}
  const text=await readSource(repository,path);
  if(text===null){warnings.push(`略過原碼預覽：${path}（大小、編碼或秘密檢查）`);continue;}
  sourceBytes+=Buffer.byteLength(text);
  if(sourceBytes>limits.sourceBytes){bounded=true;continue;}
  texts.set(path,text);
  onSource?.(path,text);
  const fileHash=sha(text);
  row.fileHash=fileHash;
  let result: any={};
  try{
   if(['javascript','jsx','typescript'].includes(lang)){
    try{result=extractJavaScript(text,path);}
    catch{result=extractJavaScript(text,path,{extended:true});}
   }else if(lang==='python')result=extractPython(text,path);
   else if(lang==='go')result={symbols:extractGo(text,path),imports:extractGoImports(text,path)};
   else if(lang==='java'){
    result=extractJava(text,path);
    javaClasses.set(result.classKey,path);
   }
   if(lang==='sql')tables.push(...extractTables(text,path,notes.tableNotes));
   if(lang==='compose')containers.push(...extractCompose(text,path));
   if(lang==='caddy')for(const m of text.matchAll(/^\s*(reverse_proxy|handle_path|handle|import)\s+([^\n{]+)/gm)){
    const line=lineAt(text,m.index);
    entrypoints.push({path,line,directive:m[1],value:m[2].trim(),sources:[{path,line}]});
   }
  }catch{warnings.push(`無法擷取語法，保留檔案原碼：${path}`);}
  imports.push(...(result.imports??[]));
  calls.push(...(result.calls??[]).slice(0,250));
  for(const [id,symbol] of Object.entries<any>(result.symbols??{})){
   const bytes=Buffer.byteLength(symbol.code);
   if(symbolCount===limits.symbols||snippetBytes+bytes>limits.snapshotCodeBytes){bounded=true;break;}
   snippetBytes+=bytes;
   symbols[id]=symbol;module.symbolIds.push(id);symbolCount++;
  }
  if(!module.symbolIds.length){
   const id=`file:${path}`;
   sources[id]={id,name,path,language:lang,fileHash,startLine:1,endLine:text.split('\n').length,code:text};
   module.sourceId=id;
  }
 }
 const resolvedImports=resolveImports(imports,modules,javaClasses,goModule);
 const connections=inferredConnections(resolvedImports,modules);
 const curated: Record<string, any>=applyMapNotes({notes,modules,symbols,texts,connections,entrypoints,warnings});
 const services=curated.services;
 if(!services.length)services.push({id:'root',name:'根目錄',description:'這份快照沒有可收錄的檔案。',modules:[]});
 const flows=curated.flows.length?curated.flows:inferredFlows(services,connections,modules,resolvedImports);
 const {board,messages}=curated;
 if(inventory.truncated||bounded)warnings.push('達到掃描上限；白板只呈現已收錄的檔案或符號。');
 warnings.push('JS／TS 使用 Acorn 或 Babel AST，Python 使用標準 ast；Go 使用詞法掃描，不宣稱 Go AST 或型別分析，Java 採保守宣告掃描。');
 warnings.push('連線來自靜態 import 或人工註記。流程用於閱讀來源，執行路徑可能不同。');
 const {method,dirty}=inventory;
 const sourceRepo=repoSlug(repo)??repoSlug(notes.repo)??inventory.repo;
 const commit=shaRef.test(revision??'')?revision:inventory.revision==='unavailable'&&shaRef.test(sourceRevision??'')?sourceRevision:inventory.revision;
 const coverage={roots,inventoryMethod:method,files:files.length,sourceFiles:texts.size,testOrFixtureFiles:files.filter(f=>f.category==='test-or-fixture').length,symbols:symbolCount,services:services.length,tables:tables.length,containers:containers.length,byRoot:Object.fromEntries(roots.map(r=>[r,files.filter(f=>pathWithin(f.path,r)).length])),warnings};
 const atlas={version:3,services,modules,connections:curated.connections,tables,messages,inventory:files,containers,entrypoints,imports:resolvedImports,calls,coverage};
 return {
  version:1,project:curated.project??summary.name??(inventory.prefix?basename(repository):(sourceRepo?.split('/').at(-1)||basename(repository))),
  description:curated.description??summary.description??`從 ${services.length} 個目錄或服務探索 ${modules.length} 個檔案。`,
  heading:curated.heading,hostGroup:curated.hostGroup,board,flows,flowSources:curated.flowSources,repo:sourceRepo,ref:shaRef.test(commit)?commit:(curated.ref??'HEAD'),
  pathPrefix:inventory.prefix,reviewedRevision:curated.reviewedRevision,nodes:curated.nodes??services.map(s=>({...s,paths:s.modules})),
  symbols,sources,atlas,
  codeSnapshot:{revision:commit,dirty:revision?false:dirty,snapshotHash:sha(JSON.stringify({symbols,sources,atlas})),source:'靜態來源快照'},
 };
}
