import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { localWorkspace, loginFixture, groupId, demoOwnerId } from '../helpers/l11-local.mjs';
import { createMailClient } from '../../../client/mail-client.mjs';
import { createPgStore } from '../../../bot/src/store-pg.mjs';

test('group-bound web role, task Mail receipts, decision retries and notifications on real Postgres/Mail', { timeout: 240_000 }, async t => {
  const f = await localWorkspace(t);
  const owner = await loginFixture(f.origin);
  const member = await loginFixture(f.origin, 43);
  const mail = createMailClient(f.mailConfig);
  const otherPool = f.poolFor('group-b');

  const dashboard = await owner('/api/pm/dashboard');
  assert.equal(dashboard.status, 200, await dashboard.clone().text());
  assert.equal((await owner('/api/pm/dashboard?group_id=group-b')).status, 403);
  assert.equal((await owner('/api/pm/tasks', { title: 'Foreign assignee', operation: randomUUID(),
    assignee: '00000000-0000-4000-8000-0000000000b3' })).status, 404);
  const request = { operation: randomUUID(), title: 'Integration task', body: 'Verify an idempotent Mail receipt',
    assignee: demoOwnerId };
  const results = await Promise.all([owner('/api/pm/tasks', request), owner('/api/pm/tasks', request)]);
  for (const response of results) assert.equal(response.status, 201, await response.clone().text());
  const [task, replay] = await Promise.all(results.map(result => result.json()));
  assert.equal(task.mail_id, replay.mail_id);
  const sent = (await mail.readMessage(Number(task.mail_id))).message;
  assert.equal(JSON.parse(sent.body_md).kind, 'task');
  assert.equal((await owner('/api/pm/tasks/' + task.id, { operation: randomUUID(), status: 'blocked' })).status, 200);
  const all = await (await owner('/api/pm/tasks?status=blocked')).json();
  assert.equal(all.tasks.length, 1);
  assert.notEqual(all.tasks[0].mail_id, task.mail_id);
  assert.equal((await otherPool.query('select * from project_management.tasks')).rowCount, 0);
  assert.equal((await otherPool.query("update project_management.tasks set status='done'")).rowCount, 0);

  const interrupted = { operation: randomUUID(), title: 'Recover a task after the Mail response was lost' };
  f.failTask(true);
  assert.equal((await owner('/api/pm/tasks', interrupted)).status, 503);
  const pendingTask = (await (await owner('/api/pm/tasks')).json()).pending.find(p => p.id === interrupted.operation);
  assert.ok(pendingTask);
  assert.equal((await member('/api/pm/tasks/retry', { operation: interrupted.operation })).status, 404);
  f.failTask(false);
  const recovered = await owner('/api/pm/tasks/retry', { operation: interrupted.operation });
  assert.equal(recovered.status, 200, await recovered.clone().text());
  assert.equal(Number((await recovered.json()).mail_id), f.lastTaskReceipt());
  assert.ok((await (await member('/api/pm/dashboard')).json()).recent.some(i => i.subject === interrupted.title));
  assert.ok(!(await (await owner('/api/pm/dashboard')).json()).recent.some(i => i.subject === interrupted.title));

  const decisionPath = '/api/pm/decisions/' + f.draft.messageId;
  assert.equal((await member(decisionPath, { status: 'confirmed' })).status, 403);
  f.failDecision(true);
  assert.equal((await owner(decisionPath, { status: 'confirmed' })).status, 503);
  const pending = await f.decisions.getDecisionByMailId(f.draft.messageId);
  assert.equal(pending.status, 'draft');
  assert.equal(pending.mail_action.actorId, 'github:42');
  assert.equal((await owner(decisionPath, { status: 'withdrawn' })).status, 409);
  f.failDecision(false);
  const done = await owner(decisionPath, { status: 'confirmed' });
  assert.equal(done.status, 200, await done.clone().text());
  const confirmed = await done.json();
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.confirmed_by_name, '林以安');
  assert.equal((await otherPool.query('select * from decisions')).rowCount, 0);
  assert.equal(JSON.parse((await mail.readMessage(Number(confirmed.mail_message_id))).message.body_md).status, 'confirmed');
  assert.equal(f.sql("select actor_id from audit_log where action='web.decision.confirmed'"), 'github:42');

  const draft = await owner('/api/pm/decisions', { operation: randomUUID(), title: 'Retire a draft', body: 'For local validation' });
  assert.equal(draft.status, 201, await draft.clone().text());
  const drafted = await draft.json();
  const withdraw = await owner('/api/pm/decisions/' + drafted.draft_mail_id, { status: 'withdrawn' });
  assert.equal(withdraw.status, 200, await withdraw.clone().text());
  assert.equal((await withdraw.json()).status, 'withdrawn');

  const inbox = await (await owner('/api/pm/notifications')).json();
  assert.ok(inbox.some(n => n.key === 'task:' + task.mail_id));
  const key = 'handoff:' + f.handoff.messageId;
  assert.equal((await owner('/api/pm/notifications/read', { key })).status, 200);
  assert.equal((await (await owner('/api/pm/notifications')).json()).some(n => n.key === key), false);
  assert.equal((await (await member('/api/pm/notifications')).json()).some(n => n.key === key), true);
  assert.equal((await member('/api/pm/discord-dm', { enabled: '1' })).status, 409);
  assert.equal((await owner('/api/pm/discord-dm', { enabled: '0' })).status, 200);
  const query = { query: (sql, data) => f.pool.query(sql, data) };
  const botStore = createPgStore({ pool: { ...query, connect: () => f.pool.connect() }, groupId });
  // Bot production uses service_role, confirmed separately. This read verifies the persisted switch via the web role.
  assert.equal(f.sql("select enabled from project_management.discord_preferences"), 'f');
  assert.equal(await botStore.getDecisionByMailId(f.draft.messageId).then(d => d.status), 'confirmed');

  const attempt = await owner('/api/pm/status', { question: '交接摘要？' });
  assert.equal(attempt.status, 200);
  assert.equal((await attempt.json()).kind, 'answer');
  assert.equal(f.invocations(), 2);
  const limited = await owner('/api/pm/status', { question: '還有什麼？' });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).kind, 'quota');
  assert.equal(f.invocations(), 2, 'gateway must refuse before invoking the model');
});
