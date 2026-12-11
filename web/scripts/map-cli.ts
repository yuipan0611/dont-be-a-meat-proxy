import {constants} from 'node:fs';
import {access,cp,lstat,mkdir,mkdtemp,readFile,readdir,realpath,rename,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {basename,dirname,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {scanArchitecture} from './scan-architecture.ts';
import {buildUI} from './build-ui.ts';
import {agentGuideAssets,assets,csp} from '../src/assets.ts';
import {isInside,regularFile} from './map-files.ts';
import {initMap} from './map-init.ts';
import type {InitOptions} from './map-init.ts';

const marker='.hub-map-output';
const pagesMarker='.nojekyll';
const staticAssets = new Map([
 ['/', ['index.html', 'text/html; charset=utf-8']],
 ...[...assets].filter(([path]) => !agentGuideAssets.has(path) && !['/pm.js','/favicon.ico'].includes(path) && !path.endsWith('.png')),
]);
const siteFiles=new Map<string, string>([
 ...[...staticAssets].map(([path,[,type]]): [string, string]=>[path==='/'?'index.html':path.slice(1),type]),
 ['map.json','application/json; charset=utf-8'],
]);

async function canReplace(path) {
 try{
  if(!(await lstat(path)).isDirectory())throw Error('輸出路徑必須是資料夾');
 }catch(error){if(error.code==='ENOENT')return false;throw error;}
 const entries=await readdir(path);
 if(!entries.length)return true;
 const known=new Set([...siteFiles.keys(),marker,pagesMarker]);
 for(const entry of await readdir(path,{withFileTypes:true,recursive:true})){
  const file=relative(path,join(entry.parentPath,entry.name)).split(sep).join('/');
  if(['fonts','brand'].includes(file)&&entry.isDirectory())continue;
  if(!entry.isFile()||!known.has(file))throw Error('輸出資料夾含有其他檔案，請指定新目錄');
 }
 if(!entries.includes(marker)||await readFile(join(path,marker),'utf8')!=='hub-map v1\n')throw Error('輸出資料夾已存在，請指定空目錄');
 return true;
}

async function mapPaths(repository,out) {
 const root=await realpath(resolve(repository)),target=resolve(out);
 if(isInside(target,root))throw Error('輸出路徑必須位於專案子目錄或專案外');
 await mkdir(dirname(target),{recursive:true});
 const parent=await realpath(dirname(target)),destination=join(parent,basename(target));
 if(isInside(destination,root))throw Error('輸出路徑必須位於專案子目錄或專案外');
 return {root,destination};
}

export async function exportSite(repository,out,{notesFile}: {notesFile?: string}={}) {
 const {root,destination}=await mapPaths(repository,out);
 const parent=dirname(destination);
 const skip=isInside(root,destination)?[relative(root,destination).split(sep).join('/')]:[];
 const map=await scanArchitecture(root,{skip,notesFile});
 const work=await mkdtemp(join(parent,'.hub-map-'));
 const site=join(work,'site'),previous=join(work,'previous'),ui=join(work,'ui');
 try{
  await mkdir(join(site,'fonts'),{recursive:true});
  await mkdir(join(site,'brand'),{recursive:true});
  await buildUI(ui,'silent');
  for(const [path,[file,,built]]of staticAssets){
   const output=join(site,path==='/'?'index.html':path.slice(1));
   if(path==='/'){
    const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
    await writeFile(output,html
     .replace('name="hub-map-mode" content="hosted"','name="hub-map-mode" content="static"')
     .replace('<script defer src="./pm.js"></script>',''));
   }else{
    await cp(built?join(ui,file):new URL(`../public/${file}`,import.meta.url),output);
   }
  }
  await writeFile(join(site,'map.json'),JSON.stringify(map));
  await writeFile(join(site,marker),'hub-map v1\n');
  await writeFile(join(site,pagesMarker),'');
  const exists=await canReplace(destination);
  if(exists)await rename(destination,previous);
  try{await rename(site,destination);}
  catch(error){
   if(exists){
    try{await rename(previous,destination);}
    catch{throw Error(`無法還原前次輸出，檔案保留於 ${previous}`);}
   }
   throw error;
  }
  if(exists)await rm(previous,{recursive:true,force:true});
  return {destination,map};
 }finally{
  // Preserve the previous site if another process occupied the destination during replacement.
  await rm(ui,{recursive:true,force:true});
  await rm(site,{recursive:true,force:true});
  if(await access(previous,constants.F_OK).then(()=>false,()=>true))await rm(work,{recursive:true,force:true});
 }
}

export async function serveSite(directory) {
 const server=createServer(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://localhost').pathname;
   const file=path==='/'?'index.html':path.slice(1);
   if(!['GET','HEAD'].includes(req.method)||!siteFiles.has(file)){res.writeHead(404);return res.end();}
   const asset=await regularFile(directory,file);
   if(!asset){res.writeHead(404);return res.end();}
   const content=await readFile(asset.full);
   res.writeHead(200,{'Content-Type':siteFiles.get(file),'Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff'});
   res.end(req.method==='HEAD'?undefined:content);
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise<void>((ok,reject)=>server.once('error',reject).listen(0,'127.0.0.1',ok));
 return server;
}

export const mapUsage='Usage: nekonode map <repo-path> [--out dir] [--serve]\n       nekonode map init <repo-path> [--out dir] [--yes | --offline]';
export async function runMap(args,{hub,log=console.log,confirm}: Pick<InitOptions, 'hub' | 'log' | 'confirm'>={}) {
 const init=args[0]==='init';
 const {values,positionals}=parseArgs({args:init?args.slice(1):args,allowPositionals:true,options:{
  out:{type:'string'},serve:{type:'boolean'},help:{type:'boolean',short:'h'},
  ...(init?{yes:{type:'boolean'},offline:{type:'boolean'}}:{}),
 }});
 if(values.help){log(mapUsage);return;}
 if(positionals.length!==1)throw Error(mapUsage);
 const repository=positionals[0],out=resolve(values.out??'hub-map-site');
 let notesFile;
 if(init){
  const {root,destination}=await mapPaths(repository,out);
  await canReplace(destination);
  notesFile=await initMap(root,{output:destination,offline:values.offline,yes:values.yes,hub,log,confirm});
 }
 const {destination,map}=await exportSite(repository,out,{notesFile});
 log(`已輸出 ${map.project} · ${map.atlas.modules.length} 個模組 · ${destination}`);
 if(init||values.serve){
  const server=await serveSite(destination);
  log(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  return server;
 }
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{await runMap(process.argv.slice(2));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
