import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStageSync, latestStageByIssue, STAGE_LABELS } from '../src/stage-sync.ts';
import { createGitHubClient } from '../src/github.ts';

const REPO = 'owner/repo';
const msg = (id, issue, stage) => ({ id, body_md: JSON.stringify({ kind: 'handoff', work_context: { issue, stage } }) });

test('newest report per issue wins; other repos, bad stages and malformed bodies ignored', () => {
  const latest = latestStageByIssue([
    msg(5, 'https://github.com/owner/repo/issues/1', 'in_progress'),
    msg(9, 'https://github.com/owner/repo/issues/1', 'blocked'),
    msg(7, 'https://github.com/owner/repo/issues/1', 'completed'),
    msg(3, 'https://github.com/owner/repo/issues/2#comment', 'failed'),
    msg(4, 'https://github.com/owner/repo-other/issues/3', 'failed'),
    msg(6, 'https://github.com/owner/repo/pull/4', 'failed'),
    msg(8, 'https://github.com/owner/repo/issues/5', 'verified'),
    { id: 10, body_md: 'legacy text' },
  ], REPO);
  assert.deepEqual([...latest], [[1, { mailId: 9, stage: 'blocked' }], [2, { mailId: 3, stage: 'failed' }]]);
});

test('sync applies each newest report once and keeps going when one issue fails', async () => {
  let topicCalls = 0;
  const mail = { async callTool(name, args) { assert.equal(name, 'fetch_topic'); topicCalls++; return args.topic_name === 'handoff'
    ? { messages: [msg(1, 'https://github.com/owner/repo/issues/1', 'blocked'), msg(2, 'https://github.com/owner/repo/issues/2', 'failed')] } : []; } };
  const calls = [];
  const github = { async setStageLabel(a) { calls.push([a.number, a.label]); if (a.number === 2 && calls.length === 2) throw new Error('boom'); return { changed: true }; } };
  const sync = createStageSync({ mail, github, repo: REPO, projectKey: '/p' });
  assert.deepEqual(await sync.tick(), { stageChanged: 1 });
  assert.deepEqual(await sync.tick(), { stageChanged: 1 }); // issue 2 retried, issue 1 skipped
  assert.deepEqual(calls, [[1, 'stage/blocked'], [2, 'stage/failed'], [2, 'stage/failed']]);
  assert.equal(topicCalls, 8);
});

function fakeGitHubApi(issue) {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    const path = new URL(url).pathname; const method = opts.method ?? 'GET';
    calls.push(`${method} ${decodeURIComponent(path)}${opts.body ? ' ' + opts.body : ''}`);
    if (method === 'GET') return new Response(JSON.stringify(issue));
    if (method === 'DELETE') return new Response('[]');
    return new Response('[]', { status: 200 });
  };
  return { calls, client: createGitHubClient({ token: 't', fetch }) };
}

test('setStageLabel swaps only stage labels and leaves others alone', async () => {
  const { calls, client } = fakeGitHubApi({ state: 'open', labels: [{ name: 'bug' }, { name: 'stage/in-progress' }] });
  assert.deepEqual(await client.setStageLabel({ repo: REPO, number: 3, label: STAGE_LABELS.blocked, allLabels: Object.values(STAGE_LABELS) }), { changed: true });
  assert.deepEqual(calls, ['GET /repos/owner/repo/issues/3', 'DELETE /repos/owner/repo/issues/3/labels/stage/in-progress', 'POST /repos/owner/repo/issues/3/labels {"labels":["stage/blocked"]}']);
});

test('setStageLabel is a no-op when already right, and never touches closed issues', async () => {
  const same = fakeGitHubApi({ state: 'open', labels: ['stage/blocked'] });
  assert.deepEqual(await same.client.setStageLabel({ repo: REPO, number: 3, label: 'stage/blocked', allLabels: Object.values(STAGE_LABELS) }), { changed: false });
  assert.equal(same.calls.length, 1);
  const closed = fakeGitHubApi({ state: 'closed', labels: ['stage/in-progress'] });
  assert.deepEqual(await closed.client.setStageLabel({ repo: REPO, number: 3, label: 'stage/completed', allLabels: Object.values(STAGE_LABELS) }), { changed: false, closed: true });
  assert.equal(closed.calls.length, 1);
  await assert.rejects(() => same.client.setStageLabel({ repo: '../x', number: 3, label: 'stage/blocked', allLabels: Object.values(STAGE_LABELS) }));
});

test('an older report left in a quieter topic never rolls the label back', async () => {
  let round = 0;
  const mail = { async callTool(_n, args) {
    if (round === 0) return args.topic_name === 'task' ? [msg(20, 'https://github.com/owner/repo/issues/1', 'completed')] : args.topic_name === 'handoff' ? [msg(10, 'https://github.com/owner/repo/issues/1', 'in_progress')] : [];
    return args.topic_name === 'handoff' ? [msg(10, 'https://github.com/owner/repo/issues/1', 'in_progress')] : [];
  } };
  const calls = [];
  const sync = createStageSync({ mail, github: { async setStageLabel(a) { calls.push(a.label); return { changed: true }; } }, repo: REPO, projectKey: '/p' });
  await sync.tick(); round = 1; await sync.tick();
  assert.deepEqual(calls, ['stage/completed']);
});

test('the high-water mark survives a restart when marks are persisted', async () => {
  let round = 0;
  const mail = { async callTool(_n, args) {
    if (round === 0) return args.topic_name === 'task' ? [msg(20, 'https://github.com/owner/repo/issues/1', 'completed')] : args.topic_name === 'handoff' ? [msg(10, 'https://github.com/owner/repo/issues/1', 'in_progress')] : [];
    return args.topic_name === 'handoff' ? [msg(10, 'https://github.com/owner/repo/issues/1', 'in_progress')] : [];
  } };
  const saved = new Map<number, number>();
  const marks = {
    async stageMarks() { return new Map(saved); },
    async setStageMark(_repo, n, id) { saved.set(n, Math.max(saved.get(n) ?? 0, id)); },
  };
  const calls = [];
  const github = { async setStageLabel(a) { calls.push(a.label); return { changed: true }; } };
  await createStageSync({ mail, github, repo: REPO, projectKey: '/p', marks }).tick();
  round = 1; // the bot restarts; the newer report has dropped out of the task topic's window
  await createStageSync({ mail, github, repo: REPO, projectKey: '/p', marks }).tick();
  assert.deepEqual(calls, ['stage/completed']);
  assert.equal(saved.get(1), 20);
});

test('owner/repo match ignores case, as GitHub does', () => {
  const latest = latestStageByIssue([msg(1, 'https://github.com/Owner/Repo/issues/7', 'handoff')], REPO);
  assert.deepEqual([...latest], [[7, { mailId: 1, stage: 'handoff' }]]);
});
