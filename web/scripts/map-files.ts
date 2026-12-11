import {execFileSync,spawn} from 'node:child_process';
import {constants} from 'node:fs';
import {lstat,open,opendir,realpath} from 'node:fs/promises';
import {resolve,relative,sep,isAbsolute} from 'node:path';

export const limits=Object.freeze({files:600,entries:20_000,fileBytes:128*1024,sourceBytes:4*1024*1024,symbols:3000,snapshotCodeBytes:8*1024*1024,depth:20});
const excluded=new Set(['.git','.hg','.svn','node_modules','vendor','build','dist','out','target','.next','.nuxt','.output','coverage','.generated','.local','private','secrets','credentials','__pycache__','.venv','venv','.terraform','.ssh','.aws']);
export const pathWithin=(path,prefix)=>path===prefix||path.startsWith(prefix+'/');
export function validPath(path) {
 return typeof path==='string'&&path.length<=512&&!/[\\:\x00-\x1f\x7f]/.test(path)&&path.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!/[ .]$/.test(part));
}

export function blockedPath(path,hide=[]) {
 if(!validPath(path)||path.split('/').length>limits.depth||hide.some(prefix=>pathWithin(path,prefix)))return true;
 const parts=path.toLowerCase().split('/'),name=parts.at(-1);
 return parts.some(part=>excluded.has(part)||part.startsWith('.env')||part.startsWith('.hub-map-'))||
  /^(?:env|(?:.*[._-])?(?:secrets?|credentials?|passwords?|tokens?|service[-_]account|private[-_]key)(?:[._-](?:local|dev|prod|development|production|staging))?)(?:\.[^.]+)?$/.test(name)||
  /^(?:id_(?:rsa|ed25519|ecdsa|dsa)(?:\.|$)|\.npmrc$|\.pypirc$|\.netrc$|\.git-credentials$)/.test(name)||
  /\.(?:key|pem|p12|pfx|jks|keystore|token|password|kdbx|tfstate)$/.test(name);
}

const secretMarker=/(?:-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:sk-(?:proj-|svcacct-)?|gsk_|xox[baprs]-)[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{35})\b)/;
const binaryControl=/[\x00-\x08\x0b\x0c\x0e-\x1f]/;
export const safeSourceText=text=>!binaryControl.test(text)&&!secretMarker.test(text);

export async function regularFile(root,path) {
 const full=resolve(root,path);
 try {
  const info=await lstat(full);
  if(!info.isFile()||await realpath(full)!==full)return null;
  return {info,full};
 } catch(error) {
  if(['ENOENT','ENOTDIR','EACCES','ELOOP'].includes(error.code))return null;
  throw error;
 }
}

export async function readSource(root,path,max=limits.fileBytes) {
 if(blockedPath(path))return null;
 const bytes=await readBoundedFile(root,path,max);
 if(!bytes)return null;
 try{
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  return safeSourceText(text)?text:null;
 }catch(error){if(error.code==='ERR_ENCODING_INVALID_ENCODED_DATA')return null;throw error;}
}

async function readBoundedFile(root,path,max) {
 const file=await regularFile(root,path);
 if(!file||file.info.size>max||file.info.nlink>1)return null;
 let handle;
 try {
  handle=await open(file.full,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  const info=await handle.stat();
  if(!info.isFile()||info.dev!==file.info.dev||info.ino!==file.info.ino||info.size>max)return null;
  const bytes=Buffer.alloc(Math.min(info.size+1,max+1));
  const {bytesRead}=await handle.read(bytes,0,bytes.length,0);
  if(bytesRead!==info.size)return null;
  return bytes.subarray(0,bytesRead);
 } catch(error) {
  if(['ENOENT','ENOTDIR','EACCES','ELOOP'].includes(error.code))return null;
  throw error;
 } finally {await handle?.close();}
}

// Only decode the bytes before '=' on assignment lines. Discard values, including malformed ones.
export async function exampleEnvKeys(root) {
 const bytes=await readBoundedFile(root,'.env.example',limits.fileBytes);
 if(!bytes)return [];
 const keys=new Set();
 for(let start=0;start<bytes.length;){
  const newline=bytes.indexOf(10,start);
  const end=newline<0?bytes.length:newline;
  const prefix=bytes.subarray(start,Math.min(start+160,end));
  const equal=prefix.indexOf(61);
  if(equal>=0){
   const key=/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(prefix.subarray(0,equal).toString('latin1'))?.[1];
   if(key)keys.add(key);
  }
  start=end+1;
 }
 return [...keys];
}

export function repoSlug(value) {
 return typeof value==='string'&&value.length<=140&&/^[\w.-]+\/[\w.-]+$/.test(value)&&value.split('/').every(p=>p!=='.'&&p!=='..')?value:null;
}

async function trackedFiles(root) {
 const child=spawn('git',['-c','core.fsmonitor=false','ls-files','-z','--cached','--','.'],{cwd:root,stdio:['ignore','pipe','ignore'],timeout:5000});
 const done=new Promise<{code?: number, error?: NodeJS.ErrnoException}>(ok=>{child.once('close',code=>ok({code}));child.once('error',error=>ok({error}));});
 const files=[];
 let pending='',truncated=false;
 child.stdout.setEncoding('utf8');
 try{
  for await(const chunk of child.stdout){
   const paths=(pending+chunk).split('\0');
   pending=paths.pop();
   for(const path of paths){
    if(files.length===limits.entries){truncated=true;break;}
    if(path)files.push(path);
   }
   if(truncated){child.kill();break;}
   if(pending.length>4096){child.kill();throw Error('inventory path exceeds bounds');}
  }
  const {code,error}=await done;
  if(code===128||error?.code==='ENOENT')return null;
  if(error)throw error;
  if(code!==0&&!truncated)throw Error('git inventory');
  return {files,truncated};
 }catch(error){
  if(error.code==='ENOENT')return null;
  if(truncated)return {files,truncated};
  throw Error('無法在掃描上限內列出 Git 追蹤檔案');
 }
}

export async function discoverFiles(root,{roots=[],hide=[]}={}) {
 const eligible=path=>!blockedPath(path,hide)&&(!roots.length||roots.some(prefix=>pathWithin(path,prefix)));
 const files=[];
 const git=(...args)=>execFileSync('git',['-c','core.fsmonitor=false',...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:4*1024*1024,timeout:5000});
 const tracked=await trackedFiles(root);
 let truncated=Boolean(tracked?.truncated),revision='unavailable',dirty=true,repo=null,prefix='';
 if(tracked){
  for(const path of [...new Set(tracked.files)]){
   if(!eligible(path)||!await regularFile(root,path))continue;
   if(files.length===limits.files){truncated=true;break;}
   files.push(path);
  }
  try{revision=git('rev-parse','HEAD').trim();dirty=Boolean(git('status','--porcelain','--untracked-files=no','--','.').trim());}catch{}
  try{prefix=git('rev-parse','--show-prefix').trim();}catch{}
  try{repo=repoSlug(git('config','--local','--get','remote.origin.url').trim().match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i)?.[1]);}catch{}
 }else{
  let visited=0;
  async function walk(parent=''){
   const entries=[];
   for await(const entry of await opendir(resolve(root,parent))){
    if(++visited>limits.entries){truncated=true;break;}
    entries.push(entry);
   }
   entries.sort((a,b)=>a.name.localeCompare(b.name,'en'));
   for(const entry of entries){
    const path=parent?parent+'/'+entry.name:entry.name;
    if(blockedPath(path,hide)||entry.isSymbolicLink())continue;
    if(entry.isDirectory()&&(!roots.length||roots.some(r=>pathWithin(path,r)||pathWithin(r,path))))await walk(path);
    else if(entry.isFile()&&eligible(path))files.push(path);
    if(files.length>=limits.files||visited>limits.entries){truncated=true;return;}
   }
  }
  await walk();
 }
 return {files,revision,dirty,repo,prefix,truncated,method:tracked?'git ls-files (tracked repository files)':'filesystem (regular files only)'};
}

export function isInside(parent,child){
 const distance=relative(parent,child);
 return distance===''||(!isAbsolute(distance)&&distance!=='..'&&!distance.startsWith('..'+sep));
}
