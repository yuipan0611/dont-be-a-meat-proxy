import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.ts';

const map={symbols:{},codeSnapshot:{revision:'fixture'},repo:'owner/repo',nodes:[],edges:[]};
function drawioDir(){
 const dir=mkdtempSync(join(tmpdir(),'drawio-test-'));
 writeFileSync(join(dir,'index.html'),'<!doctype html><title>draw.io</title>');
 mkdirSync(join(dir,'js'));
 writeFileSync(join(dir,'js','app.min.js'),'console.log(1)');
 writeFileSync(join(dir,'secret.txt'),'x');
 return dir;
}
async function fixture(t,{dir=drawioDir()}={}){
 const member={member_id:'test-member',identity_id:'link',group_id:'group-a',display_name:'Member'};
 const accounts={async login(){return member;},async session(){return member;}};
 const server=createApp({map,data:{async snapshot(){return {items:[]};}},accounts,groupId:'group-a',origin:'https://hub.example',
  providerConfig:{discord:{clientId:'id',clientSecret:'secret'}},drawioDir:dir,
  fetchImpl:async url=>new Response(JSON.stringify(url.endsWith('/token')?{access_token:'private'}:{id:'200000000000000001'}))});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
 const get=(path,opts={})=>fetch(base+path,{redirect:'manual',...opts});
 async function login(){const r=await get('/auth/login');const state=new URL(r.headers.get('location')).searchParams.get('state');const done=await get('/auth/callback?code=code&state='+state,{headers:{cookie:'hub_oauth='+state}});return done.headers.get('set-cookie').match(/hub_session=[^;]+/)[0];}
 return {get,login};
}

test('draw.io editor files require a signed-in member',async t=>{
 const f=await fixture(t);
 assert.equal((await f.get('/drawio/index.html')).status,401);
 const cookie=await f.login();
 const page=await f.get('/drawio/index.html',{headers:{cookie}});
 assert.equal(page.status,200);
 assert.match(page.headers.get('content-type'),/^text\/html/);
 assert.match(await page.text(),/draw\.io/);
 const js=await f.get('/drawio/js/app.min.js',{headers:{cookie}});
 assert.equal(js.status,200);
 assert.match(js.headers.get('content-type'),/javascript/);
 const root=await f.get('/drawio/',{headers:{cookie}});
 assert.equal(root.status,200,'目錄網址回傳 index.html');
});

test('draw.io gets its own same-origin-only policy and may be framed only by this site',async t=>{
 const f=await fixture(t),cookie=await f.login();
 const page=await f.get('/drawio/index.html',{headers:{cookie}});
 const csp=page.headers.get('content-security-policy');
 assert.match(csp,/frame-ancestors 'self'/);
 assert.match(csp,/connect-src 'self'/);
 assert.doesNotMatch(csp,/https?:/,'不允許載入外部網站');
 // 一般頁面維持原本嚴格的政策，不能被任何網站嵌入
 const login=await f.get('/login');
 assert.match(login.headers.get('content-security-policy'),/frame-ancestors 'none'/);
});

test('draw.io file serving blocks path traversal and unknown files',async t=>{
 const f=await fixture(t),cookie=await f.login();
 for(const path of ['/drawio/../server.mjs','/drawio/%2e%2e/%2e%2e/package.json','/drawio/js/..%2f..%2fsecret.txt','/drawio/nope.js','/drawio/%00.js']){
  const r=await f.get(path,{headers:{cookie}});
  assert.ok([400,404].includes(r.status),path+' → '+r.status);
 }
 const post=await f.get('/drawio/index.html',{method:'POST',headers:{cookie}});
 assert.equal(post.status,405);
});

test('missing draw.io install answers 404 instead of failing',async t=>{
 const f=await fixture(t,{dir:join(tmpdir(),'drawio-missing-'+Date.now())}),cookie=await f.login();
 assert.equal((await f.get('/drawio/index.html',{headers:{cookie}})).status,404);
});
