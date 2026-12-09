import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectItem, safeLink, issueStage, createData} from '../src/data.mjs';
import {validateWorkContext} from '../../client/mail-client.mjs';
const map={repo:'owner/repo',nodes:[],symbols:{}};

test('failed stage and blocker survive projection; malformed blocker dropped',()=>{
 const i=projectItem({id:1,body_md:JSON.stringify({work_context:{stage:'failed',x_blocker:{who:'agent-rag',needs:'Drive 回 403',needs_human:true}}})},map);
 assert.equal(i.stage,'failed');assert.deepEqual(i.blocker,{who:'agent-rag',needs:'Drive 回 403',needsHuman:true});
 assert.equal(projectItem({id:2,body_md:JSON.stringify({work_context:{stage:'blocked',x_blocker:'x'}})},map).blocker,null);
 assert.equal(projectItem({id:3,body_md:JSON.stringify({work_context:{x_blocker:{needs_human:true}}})},map).blocker,null);
});

test('issue stage comes from one stage/* label or the close reason',()=>{
 assert.equal(issueStage({state:'open',labels:[]}),'open');
 assert.equal(issueStage({state:'open',labels:[{name:'stage/in-progress'},{name:'bug'}]}),'in_progress');
 assert.equal(issueStage({state:'open',labels:['stage/failed']}),'failed');
 assert.equal(issueStage({state:'open',labels:[{name:'stage/blocked'},{name:'stage/handoff'}]}),'open');
 assert.equal(issueStage({state:'closed',state_reason:'completed'}),'completed');
 assert.equal(issueStage({state:'closed',state_reason:'not_planned'}),'canceled');
});

test('Drive and Docs result links are allowed (provisional); other hosts still dropped',()=>{
 assert.equal(safeLink('https://drive.google.com/drive/folders/abc',map.repo),'https://drive.google.com/drive/folders/abc');
 assert.equal(safeLink('https://docs.google.com/document/d/abc/edit',map.repo),'https://docs.google.com/document/d/abc/edit');
 assert.equal(safeLink('http://drive.google.com/x',map.repo),null);
 assert.equal(safeLink('https://user:pw@drive.google.com/x',map.repo),null);
 assert.equal(safeLink('https://drive.google.com.evil.example/x',map.repo),null);
 assert.equal(safeLink('https://example.com/x',map.repo),null);
 assert.equal(safeLink('https://github.com/owner/repo/pull/2',map.repo),'https://github.com/owner/repo/pull/2');
});

test('work context accepts failed and x_blocker, rejects malformed blockers',()=>{
 validateWorkContext({stage:'failed',x_blocker:{who:'agent-rag',needs:'缺欄位說明',needs_human:false}});
 validateWorkContext({stage:'blocked',x_blocker:{needs:'等資料'}});
 for(const b of [null,[],'x',{},{who:''},{needs_human:'yes',who:'a'},{who:'a',extra:1},{who:'a\nb'},{needs:'x'.repeat(501)}])
  assert.throws(()=>validateWorkContext({stage:'blocked',x_blocker:b}),undefined,JSON.stringify(b));
 assert.throws(()=>validateWorkContext({stage:'canceled'}));
});

test('issue assignees show the member name when github_login is linked',async()=>{
 const pool={async query(sql,args){if(/github_login/.test(sql)){assert.equal(args[0],'g');return {rows:[{login:'yuipan0611',display_name:'Yui'}]};}return {rows:[]};}};
 const data=createData({pool,map,mailConfig:{url:'http://127.0.0.1:9',token:'x',projectKey:'/g',agentName:'Guide',groupId:'g'},
  fetchImpl:async()=>new Response(JSON.stringify([{number:1,title:'t',state:'open',labels:[{name:'stage/blocked'}],html_url:'https://github.com/owner/repo/issues/1',assignees:[{login:'YuiPan0611'},{login:'someone'}],updated_at:'2026-12-09T00:00:00Z'}]))});
 const snap=await data.snapshot('g');
 assert.deepEqual(snap.issues[0].assignees,['Yui','someone']);assert.equal(snap.issues[0].stage,'blocked');assert.equal(snap.issues[0].updatedAt,'2026-12-09T00:00:00Z');
});

test('open issue reported completed stays open as reported_done',()=>{
 assert.equal(issueStage({state:'open',labels:['stage/completed']}),'reported_done');
});

test('draft decisions are part of the snapshot; a failing decisions query keeps other data',async()=>{
 const rows=[{draft_id:'dec_1',author_agent:'agent-a',subject:'要不要附全文',summary:'s',created_at:new Date('2026-12-09T00:00:00Z')}];
 let fail=false;
 const pool={async query(sql,args){if(/from public\.decisions/.test(sql)){if(fail)throw new Error('db');assert.match(sql,/status='draft'/);assert.equal(args[0],'g');return {rows};}return {rows:[]};}};
 let clock=0;
 const data=createData({pool,map,now:()=>clock,mailConfig:{url:'http://127.0.0.1:9',token:'x',projectKey:'/g',agentName:'Guide',groupId:'g'},fetchImpl:async()=>new Response('[]')});
 let snap=await data.snapshot('g');
 assert.deepEqual(snap.decisions,[{id:'dec_1',author:'agent-a',subject:'要不要附全文',summary:'s',createdAt:'2026-12-09T00:00:00.000Z'}]);assert.equal(snap.sources.decisions.ok,true);
 fail=true;clock=60_000;snap=await data.snapshot('g');
 assert.equal(snap.sources.decisions.ok,false);assert.equal(snap.decisions.length,1);
});
