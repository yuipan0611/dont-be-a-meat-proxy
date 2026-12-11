import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPageIndex} from '../public/pages.js';
import {architectureTools, connectArchitectureTools, createArchitectureActions} from '../public/webmcp.js';

function fakeContext({failAt}: {failAt?: string}={}) {
  const tools=new Map();
  const context={
    async registerTool(tool,{signal}){
      if(tool.name===failAt)throw Error('registration failed');
      tools.set(tool.name,tool);
      signal.addEventListener('abort',()=>tools.delete(tool.name),{once:true});
    },
  };
  return {context,tools};
}

test('WebMCP validates bounded arguments and rechecks authorization before each valid call',async ()=>{
  const {context,tools}=fakeContext();
  let active=true, checks=0, calls=0;
  await new Promise<void>(resolve=>{
    connectArchitectureTools({
      context,
      async authorize(){
        checks++;
        if(!active)throw Object.assign(new Error('private detail'),{status:401});
      },
      run(name,input){calls++;return {name,input};},
      onStatus(status){assert.equal(status,'ready');resolve();},
    });
  });
  const search=tools.get('search_architecture').execute;
  const open=tools.get('open_architecture_page').execute;
  assert.equal((await search({query:'  '})).error.code,'INVALID_INPUT');
  assert.equal((await search({query:'Mail',limit:13})).error.code,'INVALID_INPUT');
  assert.equal((await open({page_id:'home',group_id:'other'})).error.code,'INVALID_INPUT');
  assert.equal((await search({query:'Mail'})).ok,true);
  active=false;
  assert.equal((await open({page_id:'vps'})).error.code,'SIGN_IN_REQUIRED');
  assert.equal(checks,2);
  assert.equal(calls,1);
});

test('WebMCP rolls back partial registration and stops in-flight calls at teardown',async ()=>{
  const failure=fakeContext({failAt:'get_architecture_page'});
  const status=await new Promise(onStatus=>connectArchitectureTools({
    context:failure.context,onStatus,authorize:assert.fail,run:assert.fail,
  }));
  assert.equal(status,'unavailable');
  assert.equal(failure.tools.size,0);

  const {context,tools}=fakeContext();
  let allow;
  const authorize=()=>new Promise(resolve=>{allow=resolve;});
  let stop;
  await new Promise(onStatus=>{stop=connectArchitectureTools({context,authorize,run:assert.fail,onStatus});});
  assert.equal(tools.size,architectureTools.length);
  const pending=tools.get('open_architecture_page').execute({page_id:'home'});
  stop();
  allow();
  assert.equal((await pending).error.code,'CANCELLED');
  assert.equal(tools.size,0);
});

test('architecture actions share page search and disclose only selected snapshot metadata',()=>{
  const symbolId='client/send.mjs#send';
  const flows=[{id:'handoff',name:'Mac 交接給 Windows',description:'跨裝置交接',steps:[
    ['client','保存交接','保存至 Mail','MCP'],
  ]}];
  const map={
    flows,
    pathPrefix:'packages/example/',
    repo:'owner/repo',
    ref:'master',
    flowSources:{handoff:{'保存交接':[symbolId]}},
    codeSnapshot:{revision:'a'.repeat(40),dirty:true,snapshotHash:'b'.repeat(64)},
    atlas:{
      services:[{id:'client',name:'Mac／Windows 工作站',description:'跨電腦交接'}],
      modules:[{id:'module:client/send.mjs',serviceId:'client',symbolIds:[symbolId]}],
      connections:[],
    },
    symbols:{[symbolId]:{name:'send',path:'client/send.mjs',startLine:4,code:'PROTECTED_SOURCE'}},
  };
  const pages=createPageIndex(map);
  let open='home';
  const actions=createArchitectureActions({
    map,pages,flows,origin:'http://localhost:8086',currentPage:()=>pages.get(open),
    openPage:id=>{open=id;},
  });
  assert.equal(actions.search_architecture({query:'Mac 交接到 Windows'}).matches[0].page_id,'flow:handoff');
  assert.deepEqual(actions.search_architecture({query:'不存在的頁面'}).matches,[]);
  assert.equal(actions.open_architecture_page({page_id:'flow:handoff'}).url,'http://localhost:8086/architecture#page=flow%3Ahandoff');
  const flow=actions.get_architecture_page({});
  assert.equal(flow.step_scope,'tutorial_sequence');
  assert.equal(flow.steps[0].sources[0].line,4);
  assert.equal(flow.steps[0].sources[0].version,'repository_reference');
  assert.equal(flow.steps[0].sources[0].github_url,'https://github.com/owner/repo/blob/master/packages/example/client/send.mjs#L4');
  assert.match(flow.steps[0].sources[0].snapshot_url,/#page=code%3A/);
  assert.equal(actions.open_architecture_page({page_id:'code:' + symbolId}),null);
  assert.equal(actions.get_architecture_page({page_id:'code:' + symbolId}),null);
  assert.doesNotMatch(JSON.stringify(flow),/PROTECTED_SOURCE/);
});
