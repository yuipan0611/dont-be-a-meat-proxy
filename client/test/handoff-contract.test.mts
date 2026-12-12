import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { confirmMail, deliveryLabel } from '../contracts/handoff.mts';
const pending = { state: 'queued' as const, idempotencyKey: 'fixture-key', threadId: 'fixture-thread' };
const fixtures = JSON.parse(await readFile(new URL('../../experiments/handoff/fixtures.json', import.meta.url)));
test('TS state projection agrees with offline Python reporting fixtures', () => {
  for (const c of fixtures.filter(c => !c.invalid)) assert.equal(deliveryLabel(c.input), c.label);
});
test('external receipt validation rejects malformed fields without manufacturing delivery evidence', () => {
  for (const raw of [null, [], true, '42', {message_id: -1}, {message_id: 1.5},
    {message_id: Number.MAX_SAFE_INTEGER + 1}, {message_id: 42, created_ts: 1},
    {message_id: 42, idempotent_replay: 'true'}, {message_id: 42, status: 'agent_accepted'}]) {
    assert.deepEqual(confirmMail(pending, raw), {state:'unconfirmed',idempotencyKey:pending.idempotencyKey,reason:'protocol'});
  }
});
test('minimal legacy and extended native receipts retain storage-only semantics', () => {
  for (const raw of [{message_id:42}, {message_id:42,thread_id:pending.threadId,created_ts:'t',
    idempotent_replay:true,verified_sender:true,target_outcomes:[{outcome:'delivered'}]}]) {
    const result = confirmMail(pending, raw);
    assert.equal(result.state, 'mail_saved');
    assert.equal(result.messageId, 42);
    assert.doesNotMatch(deliveryLabel(result), /接手/);
  }
});
