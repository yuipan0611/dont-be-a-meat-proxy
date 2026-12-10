import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProjectManagement } from '../src/pm/service.mjs';
import { createAssistant } from '../../project-management/assistant.mjs';
import { classifyMessage } from '../../project-management/notify-format.mjs';
import { createBudget } from '../../project-management/budget.mjs';
import { createMemoryStore } from '../../bot/test/helpers/store-memory.ts';

const groupId = 'group-a';
const draft = { draft_mail_id: 14, author_agent: 'BlueLake', status: 'draft' };
const owner = { group_id: groupId, member_id: 'owner-uuid', role: 'owner',
  provider: 'github', subject: '123', display_name: 'Owner' };
const member = { ...owner, member_id: 'member-uuid', role: 'member' };
const values = fields => new URLSearchParams(fields);
const config = { groupId, map: { repo: 'test/project' } };

test('decision denies a non-confirming member before calling Mail', async () => {
  const pm = createProjectManagement({ ...config,
    decisions: { deliverDecision: () => assert.fail('unauthorized delivery') } });
  await assert.rejects(pm.decide(member, '14', values({ status: 'confirmed' })), { status: 403 });
});

test('decision delivery failure exposes a retry and requires Mail receipt before success', async () => {
  let attempts = 0;
  const decisions = {
    getDecisionByMailId: async () => draft,
    async deliverDecision(request, send) {
      const receipt = await send({ message: { fixture: true } });
      assert.equal(request.actorId, 'github:123');
      assert.equal(request.discordUserId, null);
      return { decision: { ...draft, status: 'confirmed', mail_message_id: receipt.messageId } };
    },
  };
  const pm = createProjectManagement({ ...config, decisions,
    writer: { async sendDecision() {
      if (++attempts === 1) throw new Error('temporary Mail failure');
      return { messageId: 53 };
    } },
  });
  await assert.rejects(pm.decide(owner, '14', values({ status: 'confirmed' })), { status: 503 });
  assert.equal(draft.status, 'draft');
  const result = await pm.decide(owner, '14', values({ status: 'confirmed' }));
  assert.equal(result.mail_message_id, 53);
});

test('assistant daily cap refuses the web question before any model invocation', async () => {
  const store = createMemoryStore();
  const budget = createBudget({ store, clock: { nowMs: Date.now }, capUsd: 0, model: 'claude-haiku-5-5' });
  const assistant = createAssistant({ budget, tools: [], llm: { create: () => assert.fail('model invoked') } });
  const pm = createProjectManagement({ ...config, assistant, store: { auditAssistant: async () => {} } });
  assert.equal((await pm.ask(owner, values({ question: '最近交接？' }))).kind, 'quota');
});

test('GitHub synchronization without a writer credential leaves task, Mail and GitHub untouched', async () => {
  const pm = createProjectManagement({ ...config, issueEnabled: false,
    store: { stageTask: () => assert.fail('task written despite missing GitHub configuration') },
    github: { createIssue: () => assert.fail('GitHub called') },
  });
  await assert.rejects(pm.createTask(owner, values({ title: 'New', operation: '00000000-0000-4000-8000-000000000001',
    github: '1' })), { status: 409 });
});

test('Discord DM preference cannot be enabled without a linked Discord identity', async () => {
  const pm = createProjectManagement({ ...config, store: {
    notificationPreference: async () => ({ linked: false, enabled: false }),
    setDiscordPreference: () => assert.fail('no identity to enable'),
  } });
  await assert.rejects(pm.setDiscord(owner, values({ enabled: '1' })), { status: 409 });
});

test('a decision Mail receipt cannot become another draft or actionable DM', () => {
  assert.equal(classifyMessage({ topic: 'decision', id: 90,
    body_md: JSON.stringify({ v: 1, kind: 'decision_status', draft_mail_id: 14, status: 'confirmed' }) }), null);
});

test('reading decisions does not initialize or enqueue a Mail draft from a GET', async () => {
  const item = { id: '34', kind: 'decision', author: 'BlueLake', createdAt: '2026-11-19T03:00:00Z' };
  const pm = createProjectManagement({ ...config, data: { snapshot: async () => ({ items: [item] }) },
    store: { importDecision: () => assert.fail('reading decisions performed a write') },
    decisions: { listDecisions: async () => [] } });
  assert.deepEqual((await pm.listDecisions(owner)).decisions, []);
});

test('sync Issue records the configured repo receipt before Mail synchronization', async () => {
  const calls = [];
  const operation = '00000000-0000-4000-8000-000000000001';
  const pending = { id: operation, issue_state: 'pending', change: { title: 'New', body: 'Scope' } };
  const pm = createProjectManagement({ ...config, issueEnabled: true,
    store: {
      stageTask: async () => pending,
      claimIssue: async () => { calls.push('claimed'); },
      settleIssue: async (_operation, _member, url) => {
        assert.equal(url, 'https://github.com/test/project/issues/7');
        calls.push('issue receipt');
      },
      completeTask: async () => { calls.push('mail'); return { mail_id: '19' }; },
    },
    github: { async createIssue(input) {
      assert.deepEqual(input, { repo: 'test/project', title: 'New', body: 'Scope' });
      return { number: 7, url: 'https://github.com/test/project/issues/7' };
    } },
  });
  assert.equal((await pm.createTask(owner, values({ title: 'New', body: 'Scope', operation, github: '1' }))).mail_id, '19');
  assert.deepEqual(calls, ['claimed', 'issue receipt', 'mail']);
});
