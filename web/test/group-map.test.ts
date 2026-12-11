import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,readFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {create} from 'tar';
import {refreshGroupMap} from '../scripts/group-map.mjs';
import {loadGroupMap} from '../src/group-map.ts';

test('GitHub snapshot is bound to its configured group and token stays at the API origin',async t=>{
 const root=await mkdtemp(join(tmpdir(),'hub-group-map-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await writeFile(join(root,'app.js'),'export function classroom() {}');
 await writeFile(join(root,'.env'),'PRIVATE_MARKER');
 await symlink('.env',join(root,'alias.js'));
 const tarPath=join(root,'example.tar.gz');
 await create({file:tarPath,cwd:root,prefix:'owner-example-abc/',gzip:true},['app.js','.env','alias.js']);
 const archive=await readFile(tarPath),commit='1'.repeat(40),calls=[];
 const fetchImpl=async (url,options)=>{
  calls.push([String(url),options.headers?.Authorization]);
  if(String(url).startsWith('https://codeload.github.com/'))return new Response(archive);
  if(String(url).includes('/commits/'))return new Response(commit);
  return new Response(null,{status:302,headers:{location:'https://codeload.github.com/owner/example/synthetic'}});
 };
 const out=join(root,'snapshot.json');
 await refreshGroupMap({groupId:'group-a',repo:'owner/example',token:'group-token',out,fetchImpl});
 const map=await loadGroupMap(out,'group-a');
 assert.equal(map.repo,'owner/example');
 assert.equal(map.codeSnapshot.revision,commit);
 assert(map.symbols['app.js#classroom']);
 assert(!JSON.stringify(map).includes('PRIVATE_MARKER'));
 assert(!map.atlas.inventory.some(i=>i.path==='alias.js'));
 assert.equal(calls.at(-1)[1],undefined);
 assert.equal(calls[0][1],'Bearer group-token');
 await assert.rejects(loadGroupMap(out,'group-b'),/組別/);
 await assert.rejects(refreshGroupMap({
  groupId:'group-a',repo:'owner/example',token:'group-token',out,
  fetchImpl:async url=>String(url).includes('/commits/')?new Response(commit):new Response(null,{status:302,headers:{location:'https://untrusted.invalid/archive'}}),
 }),/GitHub/);
 await assert.rejects(refreshGroupMap({
  groupId:'group-a',repo:'owner/example',out,
  fetchImpl:(url,options)=>String(url).startsWith('https://codeload.github.com/')
   ? new Response(archive.subarray(0,-2))
   : fetchImpl(url,options),
 }),(error: NodeJS.ErrnoException)=>error.code==='Z_BUF_ERROR');
 assert.equal((await loadGroupMap(out,'group-a')).codeSnapshot.revision,commit);
});
