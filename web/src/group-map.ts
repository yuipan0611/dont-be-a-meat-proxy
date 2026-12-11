import {readFile,stat} from 'node:fs/promises';
import {repoSlug} from '../scripts/map-files.mjs';

export const validGroup=id=>typeof id==='string'&&/^[a-z][a-z0-9-]{1,62}$/.test(id);
export async function loadGroupMap(file,groupId,{bundled}: { bundled?: () => Promise<any> }={}) {
 if(!validGroup(groupId))throw Error('組別快照與此網站的組別不符');
 const info=await stat(file);
 if(!info.isFile()||info.size>32*1024*1024)throw Error('組別快照大小或格式不符');
 const snapshot=JSON.parse(await readFile(file,'utf8'));
 if(snapshot?.schema==='hub-group-map/v1'){
  if(snapshot.groupId!==groupId)throw Error('組別快照與此網站的組別不符');
  if(!repoSlug(snapshot.repo)||snapshot.repo!==snapshot.map?.repo||
     !/^[a-f0-9]{40}$/.test(snapshot.map.codeSnapshot?.revision)||
     !Array.isArray(snapshot.map.atlas?.services)||!snapshot.map.symbols||!snapshot.map.sources)throw Error('組別快照格式不符');
  return snapshot.map;
 }
 // Existing P-7/L-09 config uses a reviewed project overlay. Scope it to the
 // bundled project's declared group and retain the scanner's source whitelist.
 const legacy=await bundled?.();
 if(!legacy||legacy.hostGroup!==groupId||snapshot?.repo!==legacy.repo)throw Error('組別快照與此網站的組別不符');
 return {
  ...legacy,
  ...(typeof snapshot.project==='string'?{project:snapshot.project}:{}),
  ...(typeof snapshot.description==='string'?{description:snapshot.description}:{}),
 };
}
