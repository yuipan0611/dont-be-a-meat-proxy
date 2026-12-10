import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.mjs';
import { createMemoryAccounts } from '../src/accounts.mjs';
import { createMemoryStore, createTeamsApi } from '../src/teams.mjs';
import { projectItem, safeLink } from '../src/data.mjs';
import { validateWorkContext } from '../../client/mail-client.mjs';
const map={symbols:{'allowed.mjs#fn':{id:'allowed.mjs#fn',code:'function fn() {}'}},codeSnapshot:{revision:'fixture'},repo:'owner/repo',nodes:[{id:'client',paths:['client/']}],edges:[]};
async function fixture(t,opts={}){
 let active=true,clock=0,calls=0,discordUser='420000000000000042';
 const data={async member(id){return active && id==='420000000000000042'?{group_id:'group-a',display_name:'Member'}:null;},async snapshot(group){assert.equal(group,'group-a');calls++;return {items:[{id:'1'}]};}};
 const accounts=createMemoryAccounts({adminEmails:['yui@example.com']});
 const fetchImpl=async(url,init)=>{
  if(url.endsWith('/token'))return new Response(JSON.stringify({access_token:'private'}));
  if(url.includes('openidconnect.googleapis.com'))return new Response(JSON.stringify(opts.googleUser??{sub:'g-1',name:'Ann',email:'ann@example.com',email_verified:true}));
  return new Response(JSON.stringify({id:discordUser,username:'member'}));
 };
 const server=createApp({map,data,accounts,origin:'https://hub.example',clientId:'id',clientSecret:'secret',now:()=>clock,fetchImpl,...opts.app});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base=`http://127.0.0.1:${server.address().port}`;
 const get=(path,opts={})=>fetch(base+path,{redirect:'manual',...opts});
 async function login(provider='',extra={}){const r=await get(`/auth${provider?'/'+provider:''}/login${extra.link?'?link=1':''}`,{headers:extra.cookie?{cookie:extra.cookie}:{}});const state=new URL(r.headers.get('location')).searchParams.get('state');const cb=provider==='google'?'/auth/google/callback':'/auth/callback';const done=await get(cb+'?code=code&state='+state,{headers:{cookie:'hub_oauth='+state}});if(done.status!==302)return {status:done.status,state};return {cookie:done.headers.get('set-cookie').match(/hub_session=[^;]+/)[0],state,location:done.headers.get('location')};}
 return {get,login,accounts,revoke(){active=false;},expire(){clock=5*3600_000;},calls:()=>calls,asDiscord(id){discordUser=id;}};
}
test('anonymous shell is public, data is private, invalid OAuth state rejected',async t=>{const f=await fixture(t);assert.equal((await f.get('/')).status,200);assert.equal((await f.get('/api/overview')).status,401);assert.equal((await f.get('/auth/callback?code=x&state=wrong')).status,400);assert.equal(f.calls(),0);});
test('OAuth state single use, Mail data rechecked against membership, no group override',async t=>{const f=await fixture(t),l=await f.login();assert.equal((await f.get('/auth/callback?code=x&state='+l.state,{headers:{cookie:'hub_oauth='+l.state}})).status,400);assert.equal((await (await f.get('/api/overview?group_id=other',{headers:{cookie:l.cookie}})).json()).items.length,1);assert.equal(f.calls(),1);f.revoke();const after=await (await f.get('/api/overview',{headers:{cookie:l.cookie}})).json();assert.deepEqual(after.items,[]);assert.equal(after.sources.mail.ok,false);assert.equal(f.calls(),1);assert.equal((await f.get('/api/items/1',{headers:{cookie:l.cookie}})).status,404);});
test('session expiry and same-origin logout',async t=>{const f=await fixture(t),l={cookie:(await f.login()).cookie};assert.equal((await f.get('/auth/logout',{method:'POST',headers:l})).status,403);assert.equal((await f.get('/auth/logout',{method:'POST',headers:{...l,origin:'https://hub.example'}})).status,200);assert.equal((await f.get('/api/overview',{headers:l})).status,401);const l2={cookie:(await f.login()).cookie};f.expire();assert.equal((await f.get('/api/overview',{headers:l2})).status,401);});
test('only safe fixed assets; data responses deny framing/cache',async t=>{const f=await fixture(t),l={cookie:(await f.login()).cookie};const r=await f.get('/api/architecture',{headers:l});assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.equal((await f.get('/architecture.json')).status,404);assert.equal((await f.get('/api/overview',{method:'POST',headers:l})).status,405);});
test('legacy, malformed and malicious metadata are handled without fabricating verification',()=>{
 for(const body of ['null','[]','old text'])assert.equal(projectItem({id:1,body_md:body},map).stage,'unreported');
 const item=projectItem({id:2,body_md:JSON.stringify({summary:'<script>x</script>',work_context:{components:4,paths:['client/hook.mjs','../secret','/private'],stage:'completed',test_result:'pass'},links:['javascript:x','https://github.com/other/repo/commit/1','https://github.com/owner/repo/pull/2']})},map);
 assert.deepEqual(item.paths,['client/hook.mjs']);assert.deepEqual(item.components,['client']);assert.equal(item.hasCommit,true);assert.equal(item.verification,'AI 回報：pass');assert.equal(item.links.length,1);assert.equal(item.summary,'<script>x</script>');
 assert.equal(safeLink('https://github.com/owner/repo-other/issues/2',map.repo),null);
});
test('metadata validation rejects invalid stage, traversal, secrets handled by normal item validation',()=>{assert.throws(()=>validateWorkContext({stage:'verified'}));assert.throws(()=>validateWorkContext({paths:['../secret']}));assert.throws(()=>validateWorkContext({paths:['a\nkey']}));validateWorkContext({stage:'blocked',components:['mail'],paths:['client/a.mjs','web/src/main.mjs']});});

test('source API requires membership and whitelist, map excludes code',async t=>{const f=await fixture(t);const path='/api/code/'+encodeURIComponent('allowed.mjs#fn');assert.equal((await f.get(path)).status,401);const login={cookie:(await f.login()).cookie};assert.equal((await(await f.get(path,{headers:login})).json()).code,'function fn() {}');const mapResponse=await(await f.get('/api/architecture',{headers:login})).json();assert.equal(mapResponse.symbols['allowed.mjs#fn'].code,undefined);assert.equal((await f.get('/api/code/'+encodeURIComponent('../../private#key'),{headers:login})).status,404);});
test('git-board API without a live source serves the build snapshot, marked as mock',async t=>{const f=await fixture(t);assert.equal((await f.get('/api/git-boards/main/git')).status,401);const {cookie}=await f.login();const r=await f.get('/api/git-boards/main/git',{headers:{cookie}});assert.equal(r.status,200);assert.equal(r.headers.get('x-hub-mock'),'build-snapshot');assert.deepEqual(Object.keys(await r.json()).sort(),['commits','nextOffset','refs','remote','tags','total']);assert.equal((await f.get('/api/git-boards/../git',{headers:{cookie}})).status,404);assert.equal((await f.get('/api/teams/team-nothere/git-boards/main/git',{headers:{cookie}})).status,404);});
test('/teams routes serve the app shell',async t=>{const f=await fixture(t);for(const p of ['/teams','/teams/team-abc123','/teams/team-abc123/boards/main'])assert.match(await (await f.get(p)).text(),/<div id="root">/);});
test('new UI shell is served; retired dark-theme assets are gone',async t=>{const f=await fixture(t);const html=await (await f.get('/')).text();assert.match(html,/<div id="root">/);assert.match(html,/\/app\.js/);for(const old of ['/explorer.js','/tech.css','/board.js'])assert.equal((await f.get(old)).status,404);});
test('team API is 501 without a backend and POST stays logout-only',async t=>{const f=await fixture(t),{cookie}=await f.login();assert.equal((await f.get('/api/teams',{headers:{cookie}})).status,501);assert.equal((await f.get('/api/teams',{method:'POST',headers:{cookie,'content-type':'application/json'},body:'{"name":"x"}'})).status,405);for(const p of ['/join/PAWS-7K2Q','/teams/team-abc123/invite'])assert.match(await (await f.get(p)).text(),/<div id="root">/);});
const ann={id:'00000000-0000-4000-8000-00000000000a',name:'Ann',isAdmin:false},bo={id:'00000000-0000-4000-8000-00000000000b',name:'Bo',isAdmin:false},cy={id:'00000000-0000-4000-8000-00000000000c',name:'Cy',isAdmin:false},yui={id:'00000000-0000-4000-8000-00000000000d',name:'Yui',isAdmin:true};
function teamsFixture(extra={}){const store=createMemoryStore();for(const a of [ann,bo,cy,yui])store.addAccount(a);let clock=1_000;const h=createTeamsApi({store,origin:'http://x',now:()=>clock,...extra});return {store,h,later(ms){clock+=ms;}};}
test('teams: create makes you lead of that team only; invites need an explicit accept',async()=>{
 const {h}=teamsFixture();
 const [s1,{team}]=await h('POST','/api/teams',{name:'  新小組 '},ann);assert.equal(s1,201);assert.equal(team.role,'owner');assert.equal(team.name,'新小組');assert.match(team.id,/^team-[0-9a-f]{8}$/);
 assert.equal((await h('POST','/api/teams',{name:''},ann))[0],400);
 assert.equal((await h('GET','/api/teams/team-zzzzzz/invite',null,ann))[0],404);
 const [,inv]=await h('GET',`/api/teams/${team.id}/invite`,null,ann);assert.match(inv.url,/^http:\/\/x\/join\/[A-Z0-9]{4}-[A-Z0-9]{4}$/);
 const code=inv.code;const [,pre]=await h('GET',`/api/invites/${code}`,null,bo);assert.equal(pre.alreadyMember,false);assert.equal(pre.inviter,'Ann');
 assert.deepEqual((await h('GET','/api/teams',{},bo))[1].teams,[]);
 assert.equal((await h('POST',`/api/invites/${code}/accept`,null,bo))[1].teamId,team.id);
 assert.deepEqual((await h('GET','/api/teams',{},bo))[1].teams.map(x=>[x.id,x.role]),[[team.id,'member']]);
 assert.equal((await h('GET',`/api/teams/${team.id}/invite`,null,bo))[0],403);
 const [,fresh]=await h('POST',`/api/teams/${team.id}/invite/reset`,null,ann);assert.notEqual(fresh.code,code);assert.equal((await h('GET',`/api/invites/${code}`,null,cy))[0],410);
 assert.equal((await h('GET',`/api/teams/${team.id}`,null,cy))[0],404,'a team you are not in does not exist to you');
});
test('teams: invites expire and run out; a lead can remove, hand over and link a repo; the admin can manage any team',async()=>{
 const checked=[];const {h,store,later}=teamsFixture({checkRepo:async r=>{checked.push(r);return r==='nobody/sees'?null:{private:r==='owner/private'};}});
 const [,{team}]=await h('POST','/api/teams',{name:'A'},ann);const id=team.id;
 const [,inv]=await h('GET',`/api/teams/${id}/invite`,null,ann);
 await h('POST',`/api/invites/${inv.code}/accept`,null,bo);
 const [,detail]=await h('GET',`/api/teams/${id}`,null,ann);assert.deepEqual(detail.members.map(m=>[m.name,m.role,m.me]),[['Ann','owner',true],['Bo','member',false]]);
 assert.equal((await h('POST',`/api/teams/${id}/members/${ann.id}/remove`,null,bo))[0],403);
 assert.equal((await h('POST',`/api/teams/${id}/members/${ann.id}/remove`,null,ann))[0],409,'the lead hands over first');
 assert.equal((await h('POST',`/api/teams/${id}/repo`,{repo:'https://github.com/Owner/Repo.git'},bo))[0],403);
 assert.equal((await h('POST',`/api/teams/${id}/repo`,{repo:'not a repo'},ann))[0],400);
 assert.equal((await h('POST',`/api/teams/${id}/repo`,{repo:'nobody/sees'},ann))[0],422);
 assert.equal((await h('POST',`/api/teams/${id}/repo`,{repo:'owner/private'},ann))[0],403,'only the admin links private repos');
 assert.equal((await h('POST',`/api/teams/${id}/repo`,{repo:'https://github.com/Owner/Repo.git'},ann))[1].team.repo,'Owner/Repo');
 assert.equal((await store.team(id)).repoPrivateOk,false);
 assert.deepEqual(checked,['nobody/sees','owner/private','Owner/Repo']);
 assert.equal((await h('POST',`/api/teams/${id}/owner`,{memberId:bo.id},ann))[1].team.role,'member');
 assert.equal((await h('GET',`/api/teams/${id}/invite`,null,ann))[0],403,'Ann is no longer lead');
 assert.equal((await h('POST',`/api/teams/${id}/members/${ann.id}/remove`,null,ann))[0],200,'members can leave');
 assert.equal((await h('GET',`/api/teams/${id}`,null,ann))[0],404);
 // Admin: sees and manages a team they are not in.
 assert.equal((await h('GET',`/api/teams/${id}`,null,yui))[1].team.admin,true);
 assert.deepEqual((await h('GET','/api/teams',{all:true},yui))[1].teams.map(x=>[x.id,x.role]),[[id,'admin']]);
 assert.deepEqual((await h('GET','/api/teams',{all:true},cy))[1].teams,[],'all=1 means nothing to non-admins');
 assert.equal((await h('POST',`/api/teams/${id}/repo`,{repo:'owner/private'},yui))[1].team.repo,'owner/private');
 assert.equal((await store.team(id)).repoPrivateOk,true);
 const [,inv2]=await h('POST',`/api/teams/${id}/invite/reset`,null,yui);
 later(8*86_400_000);assert.equal((await h('GET',`/api/invites/${inv2.code}`,null,cy))[0],410,'expired after 7 days');
 const [,inv3]=await h('GET',`/api/teams/${id}/invite`,null,bo);assert.notEqual(inv3.code,inv2.code,'an expired link is replaced when the lead opens the invite page');
});
test('teams: the admin keeps lead rights in a team they joined as a member or handed over',async()=>{
 const {h}=teamsFixture();
 const [,{team}]=await h('POST','/api/teams',{name:'Y'},yui);
 const [,inv]=await h('GET',`/api/teams/${team.id}/invite`,null,yui);
 await h('POST',`/api/invites/${inv.code}/accept`,null,bo);
 assert.equal((await h('POST',`/api/teams/${team.id}/owner`,{memberId:bo.id},yui))[1].team.role,'admin');
 assert.equal((await h('GET',`/api/teams/${team.id}`,null,yui))[1].team.role,'admin');
 assert.equal((await h('POST',`/api/teams/${team.id}/invite/reset`,null,yui))[0],200);
 assert.deepEqual((await h('GET','/api/teams',{},yui))[1].teams.map(t=>t.role),['admin']);
});
test('teams: accepting twice (two tabs) uses one seat and keeps the role',async()=>{
 const {h,store}=teamsFixture();
 const [,{team}]=await h('POST','/api/teams',{name:'T'},ann);
 const [,inv]=await h('GET',`/api/teams/${team.id}/invite`,null,ann);
 const r=await Promise.all([h('POST',`/api/invites/${inv.code}/accept`,null,bo),h('POST',`/api/invites/${inv.code}/accept`,null,bo)]);
 assert.deepEqual(r.map(x=>x[0]),[200,200]);
 assert.equal((await store.invite(inv.code)).uses,1);
 assert.equal((await store.accept(inv.code,ann.id,2_000)),true);assert.equal(await store.role(team.id,ann.id),'owner','an owner pressing join stays owner');
 assert.equal((await store.invite(inv.code)).uses,1);
});
test('server: team API runs with the signed-in account; git board of a team uses its repo',async t=>{
 const store=createMemoryStore();const pages=[];
 const gitSource={async page(repo,offset){pages.push([repo,offset]);return {commits:[],refs:[],tags:[],nextOffset:null,total:0,remote:repo,private:repo==='a/secret'};}};
 const f=await fixture(t,{app:{teamStore:store,gitSource,teams:createTeamsApi({store,origin:'https://hub.example'})}});
 const {cookie}=await f.login();const me=await (await f.get('/api/me',{headers:{cookie}})).json();store.addAccount({id:me.id,name:me.name});
 assert.equal((await f.get('/api/teams',{method:'POST',headers:{cookie,'content-type':'application/json'},body:'{"name":"x"}'})).status,403,'POST needs a same-origin Origin header');
 const post=(p,b)=>f.get(p,{method:'POST',headers:{cookie,origin:'https://hub.example','content-type':'application/json'},body:JSON.stringify(b)});
 const {team}=await (await post('/api/teams',{name:'組'})).json();
 assert.equal((await f.get(`/api/teams/${team.id}/git-boards/main/git`,{headers:{cookie}})).status,409,'no repo yet');
 await post(`/api/teams/${team.id}/repo`,{repo:'a/b'});
 assert.equal((await f.get(`/api/teams/${team.id}/git-boards/main/git?offset=100`,{headers:{cookie}})).status,200);
 assert.equal((await f.get('/api/git-boards/main/git',{headers:{cookie}})).status,200);
 assert.deepEqual(pages,[['a/b',100],['owner/repo',0]]);
 assert.equal('private' in await (await f.get('/api/git-boards/main/git',{headers:{cookie}})).json(),false);
 // A repo that turned private after linking stays hidden until an admin links it.
 await store.setRepo(team.id,'a/secret',false);
 assert.equal((await f.get(`/api/teams/${team.id}/git-boards/main/git`,{headers:{cookie}})).status,403);
 await store.setRepo(team.id,'a/secret',true);
 assert.equal((await f.get(`/api/teams/${team.id}/git-boards/main/git`,{headers:{cookie}})).status,200);
 // Someone else can't read that team's board.
 f.asDiscord('77777777777777777');const other=await f.login();
 assert.equal((await f.get(`/api/teams/${team.id}/git-boards/main/git`,{headers:{cookie:other.cookie}})).status,404);
});
test('sign-in: anyone can sign in; Google is the default when configured; linking keeps one person',async t=>{
 const f=await fixture(t,{app:{google:{clientId:'gid',clientSecret:'gs'}}});
 const r=await f.get('/auth/login');assert.match(r.headers.get('location'),/^https:\/\/accounts\.google\.com\//);
 const g=await f.login('google');const me=await (await f.get('/api/me',{headers:{cookie:g.cookie}})).json();
 assert.equal(me.name,'Ann');assert.deepEqual(me.providers,['google']);assert.equal(me.admin,false);assert.deepEqual(me.loginProviders,['discord','google']);
 // Mail data needs the Discord-linked member; link Discord to the same person.
 assert.equal((await (await f.get('/api/overview',{headers:{cookie:g.cookie}})).json()).items.length,0);
 const linked=await f.login('discord',{link:true,cookie:g.cookie});assert.equal(linked.location,'/teams?linked=discord');
 const me2=await (await f.get('/api/me',{headers:{cookie:linked.cookie}})).json();assert.equal(me2.id,me.id);assert.deepEqual(me2.providers.sort(),['discord','google']);
 assert.equal((await (await f.get('/api/overview',{headers:{cookie:linked.cookie}})).json()).items.length,1);
 // That Discord account can't be linked to a second person.
 const f2=await fixture(t,{app:{google:{clientId:'gid',clientSecret:'gs'}},googleUser:{sub:'g-2',name:'Bo'}});
 const bo=await f2.login('google');await f2.login('discord');const clash=await f2.login('discord',{link:true,cookie:bo.cookie});assert.equal(clash.status,409);
});
test('Hub project board, architecture and source stay limited to Mail members and admins',async t=>{
 const f=await fixture(t,{app:{google:{clientId:'gid',clientSecret:'gs'}}});
 const outsider=await f.login('google');
 for(const p of ['/api/git-boards/main/git','/api/architecture','/api/code/'+encodeURIComponent('allowed.mjs#fn')])assert.equal((await f.get(p,{headers:{cookie:outsider.cookie}})).status,403,p);
 assert.equal((await f.get('/api/me',{headers:{cookie:outsider.cookie}})).status,200);
 const member=await f.login('discord');
 for(const p of ['/api/git-boards/main/git','/api/architecture'])assert.equal((await f.get(p,{headers:{cookie:member.cookie}})).status,200,p);
 f.revoke();assert.equal((await f.get('/api/architecture',{headers:{cookie:member.cookie}})).status,403,'rechecked on every request');
 const f2=await fixture(t,{app:{google:{clientId:'gid',clientSecret:'gs'}},googleUser:{sub:'g-y',name:'Yui',email:'yui@example.com',email_verified:true}});
 const admin=await f2.login('google');assert.equal((await f2.get('/api/architecture',{headers:{cookie:admin.cookie}})).status,200);
});
test('sign-in: a verified Google email on the admin list makes that person admin',async t=>{
 const f=await fixture(t,{app:{google:{clientId:'gid',clientSecret:'gs'}},googleUser:{sub:'g-y',name:'Yui',email:'Yui@example.com',email_verified:true}});
 const {cookie}=await f.login('google');assert.equal((await (await f.get('/api/me',{headers:{cookie}})).json()).admin,true);
 const f2=await fixture(t,{app:{google:{clientId:'gid',clientSecret:'gs'}},googleUser:{sub:'g-z',name:'Fake',email:'yui@example.com',email_verified:false}});
 const l2=await f2.login('google');assert.equal((await (await f2.get('/api/me',{headers:{cookie:l2.cookie}})).json()).admin,false);
});
