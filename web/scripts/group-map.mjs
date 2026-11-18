import {mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {Readable,Transform,Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {extract} from 'tar';
import {blockedPath,limits,repoSlug} from './map-files.mjs';
import {scanArchitecture} from './scan-architecture.mjs';
import {validGroup} from '../src/group-map.mjs';

const sha=/^[a-f0-9]{40}$/;
const compressedLimit=24*1024*1024,archiveLimit=96*1024*1024;
function cap(limit) {
 let total=0;
 return new Transform({transform(chunk,encoding,callback){
  total+=chunk.length;
  callback(total>limit?new Error('GitHub archive exceeds the snapshot limit'):null,chunk);
 }});
}

async function downloadRepository({repo,ref,token,fetchImpl,root}) {
 const api=`https://api.github.com/repos/${repo}`;
 const headers={'User-Agent':'hub-project-map',...(token?{Authorization:`Bearer ${token}`}:{})};
 const options=accept=>({headers:{...headers,Accept:accept},redirect:'error',signal:AbortSignal.timeout(15_000)});
 const revisionResponse=await fetchImpl(`${api}/commits/${encodeURIComponent(ref)}`,options('application/vnd.github.sha'));
 if(!revisionResponse.ok||!revisionResponse.body)throw Error('無法確認 GitHub repo 或版本');
 const chunks=[];
 await pipeline(Readable.fromWeb(revisionResponse.body),cap(512),async stream=>{for await(const chunk of stream)chunks.push(chunk);});
 const revision=Buffer.concat(chunks).toString('utf8').trim();
 if(!sha.test(revision))throw Error('GitHub 未回傳 commit SHA');
 const redirect=await fetchImpl(`${api}/tarball/${revision}`,{...options('application/vnd.github+json'),redirect:'manual'});
 const location=redirect.headers.get('location');
 await redirect.body?.cancel();
 let archiveUrl;
 try{archiveUrl=new URL(location??'');}catch{throw Error('GitHub 未回傳下載位置');}
 if(redirect.status!==302||archiveUrl.origin!=='https://codeload.github.com'||archiveUrl.username||archiveUrl.password)throw Error('GitHub 下載位置無效');
 const response=await fetchImpl(archiveUrl,{redirect:'error',signal:AbortSignal.timeout(45_000)});
 if(!response.ok||!response.body||Number(response.headers.get('content-length'))>compressedLimit)throw Error('無法讀取 GitHub archive 或檔案太大');

 const seen=new Set();
 let visited=0,size=0,archiveRoot=null;
 const untar=extract({
  cwd:root,strip:1,strict:true,noMtime:true,noChmod:true,umask:0o077,maxMetaEntrySize:1024*1024,
  filter(path,entry){
   if(++visited>limits.entries){throw Error('GitHub archive 檔案數超過上限');}
   if(!['File','OldFile'].includes(entry.type))return false;
   const slash=path.indexOf('/');
   if(slash<1)return false;
   const prefix=path.slice(0,slash),relative=path.slice(slash+1);
   if(!/^[\w.-]+$/.test(prefix)||prefix==='.'||prefix==='..'||blockedPath(relative)||entry.size>limits.fileBytes)return false;
   if(archiveRoot===null)archiveRoot=prefix;
   if(prefix!==archiveRoot||seen.has(relative.toLowerCase()))return false;
   if(size+entry.size>16*1024*1024||seen.size>=limits.files)return false;
   size+=entry.size;
   seen.add(relative.toLowerCase());
   return true;
  },
 });
 // tar's parser reports completion with "close", after all admitted writes finish.
 const complete=new Promise((ok,reject)=>untar.on('close',ok).on('error',reject));
 const writable=createArchiveSink(untar);
 await Promise.all([
  pipeline(Readable.fromWeb(response.body),cap(compressedLimit),createGunzip(),cap(archiveLimit),writable),
  complete,
 ]);
 return revision;
}

function createArchiveSink(untar) {
 return new Writable({
  write(chunk,encoding,callback){
   try{if(untar.write(chunk))callback();else untar.once('drain',callback);}
   catch(error){callback(error);}
  },
  final(callback){try{untar.end();callback();}catch(error){callback(error);}},
  destroy(error,callback){if(error)untar.abort(error);callback(error);},
 });
}

export async function refreshGroupMap({groupId,repo,ref='HEAD',token,out,fetchImpl=fetch}) {
 if(!validGroup(groupId)||!repoSlug(repo)||typeof ref!=='string'||!ref||ref.length>200||/[\x00-\x20\x7f]/.test(ref)||!out)throw Error('請提供組別、owner/repo、版本和輸出路徑');
 if(token!==undefined&&token!==null&&(typeof token!=='string'||!/^[A-Za-z0-9_.-]{1,512}$/.test(token)))throw Error('GitHub token 格式不符');
 const root=await mkdtemp(join(tmpdir(),'hub-group-map-'));
 const destination=resolve(out),pending=join(dirname(destination),`.hub-map-${randomUUID()}.json`);
 try{
  const revision=await downloadRepository({repo,ref,token,fetchImpl,root});
  const map=await scanArchitecture(root,{repo,revision});
  await writeFile(pending,JSON.stringify({schema:'hub-group-map/v1',groupId,repo,map}),{flag:'wx',mode:0o600});
  await rename(pending,destination);
  return map;
 }finally{
  await rm(pending,{force:true});
  await rm(root,{recursive:true,force:true});
 }
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
  const {values}=parseArgs({options:{group:{type:'string'},repo:{type:'string'},ref:{type:'string'},out:{type:'string'}}});
  const token=process.env.HUB_MAP_GITHUB_TOKEN_FILE?(await readFile(process.env.HUB_MAP_GITHUB_TOKEN_FILE,'utf8')).trim():null;
  const map=await refreshGroupMap({groupId:values.group,repo:values.repo,ref:values.ref,token,out:values.out});
  console.log(`已建立組別架構快照 · ${map.codeSnapshot.revision.slice(0,12)} · ${map.atlas.modules.length} 個模組`);
 }catch(error){
  // Provider and filesystem errors can contain transient private URL or secret-file paths.
  const expected=/^(?:請提供|GitHub|無法|hub-map)/.test(error.message);
  console.error(expected?error.message:'組別快照更新失敗；請檢查 repo、版本、網路和檔案權限');
  process.exitCode=1;
 }
}
