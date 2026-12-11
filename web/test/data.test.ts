import type { AddressInfo } from 'node:net';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createData, projectItem} from '../src/data.ts';
test('Mail integration uses only non-consuming topics; cache and failure preserve source age',async t=>{
 const calls=[];let fail=false,clock=0;
 const server=createServer(async(req,res)=>{let body='';for await(const part of req)body+=part;const rpc=JSON.parse(body);res.setHeader('content-type','application/json');if(rpc.method==='notifications/initialized'){res.writeHead(202);res.end();return;}if(rpc.method==='initialize'){res.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result:{protocolVersion:'2024-11-05',capabilities:{},serverInfo:{name:'fake',version:'1'}}}));return;}calls.push(rpc.params);const result=fail?{isError:true,content:[{type:'text',text:'down'}]}:{content:[{type:'text',text:JSON.stringify([{id:1,created_ts:'2026-11-17T10:00:00Z',body_md:'{"kind":"handoff","summary":"saved"}'}])}]};res.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result}));});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const data=createData({map:{repo:'o/r',nodes:[]},mailConfig:{url:`http://127.0.0.1:${(server.address() as AddressInfo).port}`,token:'x',projectKey:'/group-a',agentName:'Guide',groupId:'group-a'},now:()=>clock,fetchImpl:async()=>fail?new Response('',{status:503}):new Response(JSON.stringify([{number:1,title:'t',state:'closed',html_url:'https://github.com/o/r/issues/1'}]))});
 await assert.rejects(data.snapshot('group-b'));
 const first=await data.snapshot('group-a');assert.equal(first.items.length,1);assert.equal(first.issues[0].state,'closed');assert.equal(calls.length,4);assert(calls.every(c=>c.name==='fetch_topic'));assert(calls.every(c=>c.arguments.project_key==='/group-a'));
 await data.snapshot('group-a');assert.equal(calls.length,4);clock=31_000;fail=true;const last=await data.snapshot('group-a');assert.equal(last.items[0].summary,'saved');assert.equal(last.sources.mail.ok,false);assert.equal(last.sources.mail.updatedAt,first.sources.mail.updatedAt);assert.equal(last.sources.github.ok,false);
});

test('Mail item projects only the hashed web-chat sender', () => {
  const map = { repo: 'o/r', nodes: [] };
  const hash = 'aa'.repeat(32);
  const m = { id: 1, body_md: JSON.stringify({ kind: 'help', summary: '已保存', source_session: 'web-chat:' + hash }) };
  assert.equal(projectItem(m, map).chatSender, hash);
  assert.equal(projectItem(m, map).text, '已保存');
  assert.equal(projectItem({ ...m, body_md: '{"source_session":"web-chat:private-device-session"}' }, map).chatSender, null);
  assert.equal(projectItem({ ...m, body_md: '{"source_session":"private-device-session"}' }, map).chatSender, null);
  assert.equal(Object.hasOwn(projectItem(m, map), 'source_session'), false);
});

function receiptFixture(reply, clock = () => 0) {
  return createData({ map: { repo: 'o/r', nodes: [] }, now: clock, mailConfig: {
    url: 'http://mail.example/mcp/', token: 'fixture', projectKey: '/group-a', agentName: 'HubGuide', groupId: 'group-a',
    fetch: async (_url, options) => {
      const rpc = JSON.parse(options.body);
      if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (rpc.method === 'initialize') return Response.json({ id: rpc.id, jsonrpc: '2.0', result: {} });
      assert.equal(rpc.params.name, 'get_message_delivery_receipt');
      assert.equal(rpc.params.arguments.project_key, '/group-a');
      const receipt = await reply(rpc.params.arguments.message_id);
      return receipt ? Response.json({ jsonrpc: '2.0', id: rpc.id, result: {
        content: [{ type: 'text', text: JSON.stringify(receipt) }],
      } }) : new Response(null, { status: 503 });
    },
  } });
}

test('receipts cache the saved envelope and direct acknowledgment and throttle pending receipts', async () => {
  let clock = 0;
  const calls = [];
  const initialAt = '2026-11-18T12:30:00Z';
  const acknowledgedAt = '2026-11-18T12:32:00Z';
  const data = receiptFixture(id => {
    calls.push(id);
    if (calls.length === 2) return null;
    return { message_id: id, persisted: calls.length === 1, persisted_at: calls.length === 1 ? initialAt : null,
      recipients: [
        { recipient: 'RedStone', kind: 'to', persisted: true, acknowledged: calls.length > 2, acknowledged_at: calls.length > 2 ? acknowledgedAt : null },
        { recipient: 'HubClock', kind: 'cc', persisted: true, acknowledged: false, acknowledged_at: null },
      ] };
  }, () => clock);
  const receipt = async () => (await data.receipts(['17'])).get('17');
  assert.equal((await receipt()).recipients[0].acknowledged, false);
  clock = 7999;
  assert.equal((await receipt()).persisted_at, initialAt);
  assert.deepEqual(calls, [17]);
  clock = 8000;
  assert.equal((await receipt()).persisted, true);
  clock = 15_999;
  assert.equal((await receipt()).recipients[0].acknowledged, false);
  assert.deepEqual(calls, [17, 17]);
  clock = 16_000;
  assert.equal((await receipt()).recipients[0].acknowledged_at, acknowledgedAt);
  assert.equal((await receipt()).persisted, true);
  clock = 120_000;
  assert.equal((await receipt()).recipients[0].acknowledged_at, acknowledgedAt);
  assert.deepEqual(calls, [17, 17, 17]);
});

test('overlapping receipt batches share lookups and keep at most six in flight', async () => {
  let concurrent = 0;
  let max = 0;
  const calls = [];
  const data = receiptFixture(async id => {
    calls.push(id);
    max = Math.max(max, ++concurrent);
    await new Promise(resolve => setImmediate(resolve));
    concurrent--;
    return { message_id: id, persisted: true, persisted_at: '2026-11-18T12:30:00Z', recipients: [] };
  });
  const [a, b] = await Promise.all([
    data.receipts([1, 2, 3, 4, 5, 6, 7]),
    data.receipts([7, 8, 9]),
  ]);
  assert.equal(max, 6);
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(a.get('7'), b.get('7'));
});
