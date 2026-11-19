import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { localWorkspace, loginFixture } from '../helpers/l11-local.mjs';

test('chat runs through group-scoped Postgres, validator and Mail from save to acknowledged receipt',
  { timeout: 240_000 }, async t => {
    let clock = Date.now();
    const f = await localWorkspace(t, { dataNow: () => clock });
    const owner = await loginFixture(f.origin);
    const member = await loginFixture(f.origin, 43);
    const thread = '/api/pm/chat/thread?peer=RedStone';
    const send = '/api/pm/chat/send';
    f.sql(`insert into devices (member_id,group_id,label,platform,token_id,token_prefix,token_hash,allowed_agents)
      values ('00000000-0000-4000-8000-0000000000b3','group-b','Foreign Linux','linux',
        'tok_l14testforeign','fixture',encode(sha256(convert_to('foreign-fixture','UTF8')),'hex'),'{ForeignAgent}');`);
    assert.equal((await fetch(f.origin + thread)).status, 401);
    assert.equal((await owner('/api/pm/chat/thread?peer=ForeignAgent')).status, 404);
    const list = await owner('/api/pm/chat');
    assert.equal(list.status, 200, await list.clone().text());
    assert.deepEqual((await list.json()).conversations.map(c => c.peer), ['RedStone', 'BlueLake']);

    const form = { peer: 'RedStone', text: '  原文 😀\r\n第二行', client_id: randomUUID() };
    const foreign = await owner(send, { ...form, peer: 'ForeignAgent' });
    assert.equal(foreign.status, 404);
    assert.equal((await foreign.json()).code, 'unknown_peer');
    f.failChat(true);
    const missing = await owner(send, form);
    assert.equal(missing.status, 503, await missing.clone().text());
    const missingBody = await missing.json();
    assert.equal(missingBody.code, 'retryable');
    assert.equal(missingBody.retryable, true);
    assert.match(missingBody.error, /重試/);
    f.failChat(false);
    const response = await owner(send, form);
    assert.equal(response.status, 201, await response.clone().text());
    const { message } = await response.json();
    assert.equal(message.status, 'delivered');
    assert.equal(message.text, form.text);
    const changed = await owner(send, { ...form, text: '不同內容' });
    assert.equal(changed.status, 409);

    const id = Number(message.id);
    const inbox = (await f.agent.fetchEvents({ after: 0 })).events;
    assert.deepEqual(inbox.filter(event => event.subject.startsWith('💬 ')).map(event => event.message_id), [id]);
    const { message: mail } = await f.agent.readMessage(id);
    assert.equal(mail.from, f.writer.agentName);
    assert.deepEqual(mail.to, ['RedStone']);
    assert.equal(JSON.parse(mail.body_md).text, form.text);
    async function messages(request, path) {
      const result = await request(path);
      assert.equal(result.status, 200, await result.clone().text());
      return (await result.json()).messages;
    }
    assert.deepEqual((await messages(owner, thread)).find(m => m.id === message.id), message);

    const marked = await f.agent.markRead(id);
    assert.equal(marked.read, true);
    assert.equal(marked.acknowledged, true);
    const receipt = await f.agent.callTool('get_message_delivery_receipt',
      { project_key: f.agent.projectKey, message_id: id });
    clock += 8000;
    const read = (await messages(owner, thread)).find(m => m.id === message.id);
    assert.equal(read.status, 'read');
    assert.equal(read.readAt, receipt.recipients[0].acknowledged_at);

    const reply = await f.agent.sendItem({ to: [mail.from], threadId: mail.thread_id, kind: 'help',
      subject: '聊天回覆', summary: '看到了', text: '已收到你的訊息。', sourceSession: 'local-chat-fixture' });
    clock += 5000;
    const replyId = String(reply.messageId);
    assert.equal((await messages(owner, thread)).at(-1).id, replyId);
    const ownThreadForOtherMember = await messages(member, '/api/pm/chat/thread?peer=BlueLake');
    assert.ok(ownThreadForOtherMember.every(m => m.id !== message.id && m.id !== replyId));
  });
