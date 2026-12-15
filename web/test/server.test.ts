import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.ts';
import { projectItem, safeLink } from '../src/data.ts';
import { validateWorkContext } from '../../client/mail-client.mts';
const map={symbols:{'allowed.mjs#fn':{id:'allowed.mjs#fn',code:'function fn() {}'}},codeSnapshot:{revision:'fixture'},repo:'owner/repo',nodes:[{id:'client',paths:['client/']}],edges:[]};
async function fixture(t,{groupId='group-a',ownMap=map}:{groupId?:string,ownMap?:object}={}){
 let memberGroup=groupId;
 let active=true,clock=0,calls=0;
 const member=()=>active?{member_id:'test-member',identity_id:'test-discord-link',group_id:memberGroup,display_name:'Member'}:null;
 const accounts={async login(provider,id){assert.equal(provider,'discord');return id==='200000000000000001'?member():null;},async session(s){assert.equal(s.memberId,'test-member');assert.equal(s.provider,'discord');return member();}};
 const data={async snapshot(group){assert.equal(group,groupId);calls++;return {items:[{id:'1'}]};}};
 const server=createApp({map:ownMap,data,accounts,groupId,origin:'https://hub.example',providerConfig:{discord:{clientId:'id',clientSecret:'secret'}},now:()=>clock,fetchImpl:async url=>new Response(JSON.stringify(url.endsWith('/token')?{access_token:'private'}:{id:'200000000000000001'}))});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
 const get=(path,opts={})=>fetch(base+path,{redirect:'manual',...opts});
 async function login(){const r=await get('/auth/login');const state=new URL(r.headers.get('location')).searchParams.get('state');const done=await get('/auth/callback?code=code&state='+state,{headers:{cookie:'hub_oauth='+state}});assert.equal(done.status,302);return {cookie:done.headers.get('set-cookie').match(/hub_session=[^;]+/)[0],state};}
 return {get,login,changeGroup(group){memberGroup=group;},revoke(){active=false;},expire(){clock=5*3600_000;},calls:()=>calls};
}
test('login is public, data is private, invalid OAuth state rejected',async t=>{const f=await fixture(t);assert.equal((await f.get('/login')).status,200);assert.equal((await f.get('/api/overview')).status,401);assert.equal((await f.get('/auth/callback?code=x&state=wrong')).status,400);assert.equal(f.calls(),0);});
test('retired public landing redirects without forwarding Hub parameters or serving its assets', async t => {
 const f = await fixture(t);
 for (const route of ['/', '/welcome', '/?returnTo=%2Ftasks', '/welcome?from=old']) {
  for (const method of ['GET', 'HEAD']) {
   const response = await f.get(route, {method});
   assert.equal(response.status, 302);
   assert.equal(response.headers.get('location'), 'https://pawprint-board.vercel.app/');
   assert.equal(response.headers.get('cache-control'), 'no-store');
   assert.equal(await response.text(), '');
  }
 }
 for (const route of ['/welcome.html', '/welcome.css', '/welcome.js']) {
  assert.equal((await f.get(route)).status, 404);
 }
 assert.equal(f.calls(), 0);
});
test('hosted privacy policy is publicly readable without granting access to project data', async t => {
 const f = await fixture(t);
 const home = await f.get('/login');
 const homeHtml = await home.text();
 assert.match(homeHtml, /<title>登入 · nekonode<\/title>/);
 assert.match(homeHtml, /<h1 id="pp-login-title">登入 Hub 工作台<\/h1>/);
 assert.match(homeHtml, /href="\/privacy">隱私權政策/);
 const homeHead = await f.get('/login', {method: 'HEAD'});
 assert.equal(homeHead.status, 200);
 assert.match(homeHead.headers.get('content-type'), /^text\/html/);
 assert.equal(await homeHead.text(), '');
 const policy = await f.get('/privacy');
 assert.equal(policy.status, 200);
 assert.match(policy.headers.get('content-type'), /^text\/html/);
 assert.equal(policy.headers.get('set-cookie'), null);
 const policyHtml = await policy.text();
 assert.match(policyHtml, /nekonode 隱私權政策/);
 assert.match(policyHtml, /Google.*openid/);
 assert.match(policyHtml, /Google user data/);
 const head = await f.get('/privacy', {method: 'HEAD'});
 assert.equal(head.status, 200);
 assert.equal(await head.text(), '');
 assert.equal((await f.get('/privacy.html')).status, 404);
 assert.equal((await f.get('/privacy', {method: 'POST'})).status, 405);
 assert.equal((await f.get('/api/overview')).status, 401);
 assert.equal(f.calls(), 0);
});
test('OAuth state single use, member rechecked, no group override',async t=>{const f=await fixture(t),l=await f.login();assert.equal((await f.get('/auth/callback?code=x&state='+l.state,{headers:{cookie:'hub_oauth='+l.state}})).status,400);assert.equal((await f.get('/api/overview?group_id=other',{headers:l})).status,200);assert.equal(f.calls(),1);f.revoke();assert.equal((await f.get('/api/architecture',{headers:l})).status,401);assert.equal((await f.get('/api/overview',{headers:l})).status,401);});
test('session expiry and same-origin logout',async t=>{const f=await fixture(t),l=await f.login();assert.equal((await f.get('/auth/logout',{method:'POST',headers:l})).status,403);assert.equal((await f.get('/auth/logout',{method:'POST',headers:{...l,origin:'https://hub.example'}})).status,200);assert.equal((await f.get('/api/overview',{headers:l})).status,401);const l2=await f.login();f.expire();assert.equal((await f.get('/api/overview',{headers:l2})).status,401);});
test('only safe fixed assets; data responses deny framing/cache',async t=>{const f=await fixture(t),l=await f.login();const r=await f.get('/api/architecture',{headers:l});assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.equal((await f.get('/architecture.json')).status,404);assert.equal((await f.get('/api/overview',{method:'POST',headers:l})).status,405);});
test('legacy, malformed and malicious metadata are handled without fabricating verification',()=>{
 for(const body of ['null','[]','old text'])assert.equal(projectItem({id:1,body_md:body},map).stage,'unreported');
 const item=projectItem({id:2,body_md:JSON.stringify({summary:'<script>x</script>',work_context:{components:4,paths:['client/hook.mjs','../secret','/private'],stage:'completed',test_result:'pass'},links:['javascript:x','https://github.com/other/repo/commit/1','https://github.com/owner/repo/pull/2']})},map);
 assert.deepEqual(item.paths,['client/hook.mjs']);assert.deepEqual(item.components,['client']);assert.equal(item.hasCommit,true);assert.equal(item.verification,'AI 回報：pass');assert.equal(item.links.length,1);assert.equal(item.summary,'<script>x</script>');
 assert.equal(safeLink('https://github.com/owner/repo-other/issues/2',map.repo),null);
});
test('metadata validation rejects invalid stage, traversal, secrets handled by normal item validation',()=>{assert.throws(()=>validateWorkContext({stage:'verified'}));assert.throws(()=>validateWorkContext({paths:['../secret']}));assert.throws(()=>validateWorkContext({paths:['a\nkey']}));validateWorkContext({stage:'blocked',components:['mail'],paths:['client/a.mjs','web/src/main.mjs']});});

test('source API requires membership and whitelist, map excludes code',async t=>{const f=await fixture(t);const path='/api/code/'+encodeURIComponent('allowed.mjs#fn');assert.equal((await f.get(path)).status,401);const login=await f.login();assert.equal((await(await f.get(path,{headers:login})).json()).code,'function fn() {}');const mapResponse=await(await f.get('/api/architecture',{headers:login})).json();assert.equal(mapResponse.symbols['allowed.mjs#fn'].code,undefined);assert.equal((await f.get('/api/code/'+encodeURIComponent('../../private#key'),{headers:login})).status,404);f.revoke();assert.equal((await f.get(path,{headers:login})).status,401);});

test('group move revokes the original map and group sites keep separate source whitelists',async t=>{
 const otherMap={...map,repo:'other/project',symbols:{},sources:{'file:other.js':{id:'file:other.js',code:'distinct group source'}}};
 const [a,b]=await Promise.all([fixture(t),fixture(t,{groupId:'group-b',ownMap:otherMap})]);
 const aSession=await a.login(),bSession=await b.login();
 const path='/api/code/'+encodeURIComponent('file:other.js');
 assert.equal((await b.get(path,{headers:aSession})).status,401);
 assert.equal((await a.get(path,{headers:aSession})).status,404);
 const meta=await (await b.get('/api/architecture?group=group-a',{headers:bSession})).json();
 assert.equal(meta.repo,'other/project');
 assert.equal(meta.sources['file:other.js'].code,undefined);
 assert.equal((await (await b.get(path,{headers:bSession})).json()).code,'distinct group source');
 a.changeGroup('group-b');
 assert.equal((await a.get('/api/architecture',{headers:aSession})).status,401);
});

test('For Agents discovery is public while the architecture snapshot still requires a session',async t=>{
 const f=await fixture(t);
 for(const [path,type] of [['/for-agents','text/html'],['/for-agents.md','text/markdown'],['/llms.txt','text/plain'],['/for-agents.js','text/javascript'],['/webmcp.js','text/javascript']]){
  const response=await f.get(path);
  assert.equal(response.status,200,path);
  assert.equal(response.headers.get('content-type'),type+'; charset=utf-8');
  assert.equal(response.headers.get('cache-control'),'no-store');
  const body=await response.text();
  assert.doesNotMatch(body,/owner\/repo|function fn\(\) \{\}/);
 }
 assert.equal((await f.get('/api/me')).status,401);
 assert.equal((await f.get('/api/architecture')).status,401);
 assert.equal((await f.get('/for-agents.html')).status,404);
});

test('hosted board has one branded workspace header and preserves the login redirect', async t => {
 const f = await fixture(t);
 const anonymous = await f.get('/architecture');
 assert.equal(anonymous.status, 302);
 assert.equal(anonymous.headers.get('location'), '/login');
 const headers = await f.login();
 const board = await (await f.get('/architecture', {headers})).text();
 assert.equal((board.match(/<header[ >]/g) ?? []).length, 1);
 assert.match(board, /nekonode-round-face\.svg/);
 assert.match(board, /href="\/architecture" aria-current="page"/);
 assert.match(board, /href="\/for-agents"/);
});

test('Git board deep links survive OAuth and only permit same-origin framing', async t => {
 const f = await fixture(t);
 const path = '/git-boards/release-a';
 const anonymous = await f.get(path);
 const login = anonymous.headers.get('location');
 assert.equal(login, '/login?returnTo=' + encodeURIComponent(path));
 const loginHtml = await (await f.get(login)).text();
 const oauth = loginHtml.match(/href="(\/auth\/login\/discord[^"]*)"/)[1];
 const start = await f.get(oauth);
 const state = new URL(start.headers.get('location')).searchParams.get('state');
 const callback = await f.get('/auth/callback?code=code&state=' + state, {headers:{cookie:'hub_oauth=' + state}});
 assert.equal(callback.headers.get('location'), path);
 const cookie = callback.headers.get('set-cookie').match(/hub_session=[^;]+/)[0];
 const page = await f.get(path, {headers:{cookie}});
 assert.equal(page.status, 200);
 assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self'/);
 assert.match(await page.text(), /git-board-root/);
 const workspace = await f.get('/architecture', {headers:{cookie}});
 assert.match(await workspace.text(), /href="\/git-boards\/main"/);
 f.changeGroup('group-b');
 assert.equal((await f.get(path, {headers:{cookie}})).status, 302);
 assert.doesNotMatch(await (await f.get('/login?returnTo=https://example.org/')).text(), /returnTo=/);
});

test('draft storage scope is stable for a member and distinct across groups', async t => {
 const b = await fixture(t, {groupId:'group-b'});
 const a = await fixture(t);
 const headers = await a.login();
 const owner = async (site, session) => (await (await site.get('/api/me', {headers:session})).json()).draftOwner;
 const first = await owner(a, headers);
 assert.match(first, /^[0-9a-f]{64}$/);
 assert.equal(await owner(a, await a.login()), first);
 assert.notEqual(await owner(b, await b.login()), first);
 a.revoke();
 assert.equal((await a.get('/api/me', {headers})).status, 401);
 assert.equal((await a.get('/api/architecture', {method:'POST', headers})).status, 405);
});

test('work report stages agree with the sending client, including legacy records', () => {
  for (const stage of ['in_progress', 'blocked', 'handoff', 'completed']) {
    const work = { stage };
    validateWorkContext(work);
    assert.equal(projectItem({ id: 1, body_md: JSON.stringify({ work_context: work }) }, map).stage, stage);
  }
  for (const stage of ['verified', 'unreported', null, 1]) {
    assert.throws(() => validateWorkContext({ stage }), (e: { details: { field: string } }) => e.details.field === 'workContext.stage');
    const body = JSON.stringify({ work_context: { stage, test_result: 'passed' } });
    assert.equal(projectItem({ id: 1, body_md: body }, map).stage, 'unreported');
  }
});

test('only displayable test result text becomes a verification note', () => {
  const verification = value => projectItem({
    id: 1, body_md: JSON.stringify({ work_context: { stage: 'completed', test_result: value } }),
  }, map).verification;
  for (const value of [undefined, null, '', '  ', true, 1, {}, ['passed']]) {
    assert.equal(verification(value), '尚無測試結果');
  }
  assert.equal(verification('27 passed'), 'AI 回報：27 passed');
  assert.equal(verification('x'.repeat(510)), 'AI 回報：' + 'x'.repeat(500));
  const sensitive = 'x'.repeat(501) + '-----BEGIN PRIVATE KEY-----';
  assert.equal(verification(sensitive), '尚無測試結果');
});

test('work reports preserve valid references in legacy mail and resolve Windows paths', () => {
  const knownSymbol = 'client/hook.mjs#run';
  const workMap = { ...map, symbols: { [knownSymbol]: {} } };
  const badPaths = ['/tmp/a', 'C:\\temp\\a', '\\\\server\\share\\a', 'D:local', '../parent',
    'client/a\nb', '  ', 'x'.repeat(241), 2];
  for (const path of badPaths) {
    assert.throws(() => validateWorkContext({ paths: [path] }), (e: { details: { field: string } }) => e.details.field === 'workContext.paths');
  }
  const workContext = { paths: ['client\\hook.mjs', 'web/src/main.mjs'],
    components: ['unknown'], symbols: ['client\\hook.mjs#run', 'missing.mjs#run'] };
  validateWorkContext(workContext);
  const item = projectItem({ id: 1, body_md: JSON.stringify({ work_context: {
    ...workContext, paths: [...badPaths, 'sk-' + 'x'.repeat(24), ...workContext.paths],
  } }) }, workMap);
  assert.deepEqual(item.paths, ['client/hook.mjs', 'web/src/main.mjs']);
  assert.deepEqual(item.components, ['client']);
  assert.deepEqual(item.symbols, [knownSymbol]);
});

test('work reports cap legacy references at the sending limit', () => {
  const paths = Array.from({ length: 41 }, (_, index) => `client/${index}.mjs`);
  const components = Array.from({ length: 41 }, (_, index) => `component-${index}`);
  const symbols = paths.map(path => `${path}#run`);
  for (const [key, values] of Object.entries({ paths, components, symbols })) {
    assert.throws(() => validateWorkContext({ [key]: values }), (e: { details: { field: string } }) => e.details.field === 'workContext.' + key);
  }
  const workMap = { ...map, nodes: components.map(id => ({ id, paths: [] })),
    symbols: Object.fromEntries(symbols.map(id => [id, {}])) };
  const item = projectItem({ id: 1, body_md: JSON.stringify({
    work_context: { paths, components, symbols },
  }) }, workMap);
  assert.deepEqual(item.paths, paths.slice(0, 40));
  assert.deepEqual(item.components, components.slice(0, 40));
  assert.deepEqual(item.symbols, symbols.slice(0, 40));
});

test('work reports distinguish unmatched component IDs from missing annotations', () => {
  const project = (workContext?: unknown) => projectItem({
    id: 1, body_md: JSON.stringify({ work_context: workContext }),
  }, map);
  assert.deepEqual(project().unmatchedComponents, []);

  const unmatched = project({ components: ['retired-worker', 'retired-worker', '/outside', 4, 'sk-' + 'x'.repeat(24)] });
  assert.deepEqual(unmatched.components, []);
  assert.deepEqual(unmatched.unmatchedComponents, ['retired-worker']);

  const matched = project({ components: ['client', 'retired-worker'], paths: ['client/hook.mjs'] });
  assert.deepEqual(matched.components, ['client']);
  assert.deepEqual(matched.unmatchedComponents, ['retired-worker']);
});
