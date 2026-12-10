import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTeamEvent, createTeamEventsDelivery } from '../src/team-events.ts';
import { DiscordSendError } from '../src/deliver.ts';

const ORIGIN = 'https://hub.example.org';
const ev = (over = {}) => ({
  eventId: 7, linkId: 'l1', guildId: '10000000000000001', channelId: '20000000000000001',
  teamId: 'team-abc123', teamName: '貓爪組', kind: 'member_joined', actorName: '小明', repo: null,
  createdAt: new Date(), attempts: 0, ...over,
});

test('member joined: names the person and the team, with the team board button', () => {
  const p = renderTeamEvent(ev(), { webOrigin: ORIGIN });
  assert.match(p.content, /^「貓爪組」來了新夥伴：小明！/);
  assert.equal(p.components[0].components[0].url, 'https://hub.example.org/teams/team-abc123');
  assert.equal(p.components[0].components[0].label, '打開白板');
});

test('each kind says what happened in the first sentence', () => {
  const first = (over) => renderTeamEvent(ev(over), { webOrigin: ORIGIN }).content.split('\n')[0];
  assert.match(first({ kind: 'member_left' }), /小明 離開了「貓爪組」.*交接/);
  assert.match(first({ kind: 'owner_changed' }), /現在由 小明 當組長/);
  assert.match(first({ kind: 'repo_linked', repo: 'yui/app', actorName: null }), /接上了 `yui\/app`/);
  assert.match(first({ kind: 'repo_unlinked', repo: 'yui/app', actorName: null }), /斷開了/);
  assert.match(first({ actorName: null }), /一位組員/);
});

test('names cannot ping anyone', () => {
  const p = renderTeamEvent(ev({ actorName: '@everyone', teamName: '<@123456>' }), { webOrigin: ORIGIN });
  assert.doesNotMatch(p.content, /@everyone|<@123456>/);
});

function fakeStore(rows) {
  const marks = [];
  return { marks, async pendingTeamEvents() { return rows.splice(0); }, async markTeamEvent(eventId, linkId, outcome) { marks.push({ eventId, linkId, ...outcome }); } };
}

test('delivery posts each pending event in its channel and records the result', async () => {
  const store = fakeStore([ev(), ev({ eventId: 8, linkId: 'l2', channelId: '20000000000000002', kind: 'owner_changed' })]);
  const posts = [];
  const discord = { async sendToChannel(g, c, payload) { posts.push({ g, c, payload }); return { messageId: `m${posts.length}` }; } };
  const r = await createTeamEventsDelivery({ store, discord, webOrigin: ORIGIN }).tick();
  assert.deepEqual(r, { teamEventsSent: 2, teamEventsFailed: 0 });
  assert.deepEqual(posts.map((p) => p.c), ['20000000000000001', '20000000000000002']);
  assert.deepEqual(store.marks.map((m) => [m.eventId, m.linkId, m.state, m.messageId]), [[7, 'l1', 'sent', 'm1'], [8, 'l2', 'sent', 'm2']]);
});

test('a maybe-posted message is marked unknown (never resent); a refused one is marked failed', async () => {
  const store = fakeStore([ev(), ev({ eventId: 8 })]);
  let n = 0;
  const discord = { async sendToChannel() {
    n++;
    throw new DiscordSendError('x', { outcome: n === 1 ? 'unknown' : 'failed', code: 'c' });
  } };
  const logs = [];
  const r = await createTeamEventsDelivery({ store, discord, webOrigin: ORIGIN, log: (x) => logs.push(x) }).tick();
  assert.deepEqual(r, { teamEventsSent: 0, teamEventsFailed: 2 });
  assert.deepEqual(store.marks.map((m) => m.state), ['unknown', 'failed']);
  assert.equal(logs.length, 2);
});
