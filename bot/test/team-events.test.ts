import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTeamEvent, createTeamEventsDelivery } from '../src/team-events.ts';
import { DiscordSendError } from '../src/deliver.ts';

const ORIGIN = 'https://hub.example.org';
const G = '10000000000000001';
const ev = (over = {}) => ({
  eventId: 7, linkId: 'l1', guildId: '10000000000000001', channelId: '20000000000000001',
  teamId: 'aaaaaaaa-0000-4000-8000-000000000001', teamName: '貓爪組', kind: 'member_joined', actorName: '小明', repo: null,
  createdAt: new Date(), attempts: 0, ...over,
});

test('member joined: names the person and the team, with the team board button', () => {
  const p = renderTeamEvent(ev(), { webOrigin: ORIGIN });
  assert.match(p.content, /^「貓爪組」來了新夥伴：小明！/);
  assert.equal(p.components[0].components[0].url, 'https://hub.example.org/teams/aaaaaaaa-0000-4000-8000-000000000001/board');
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
  const claims = [];
  return {
    marks, claims,
    guilds: [],
    async pendingTeamEvents(limit, guildId) { this.guilds.push(guildId); return rows.splice(0); },
    async claimTeamEvent(eventId, linkId) { claims.push([eventId, linkId]); return true; },
    async markTeamEvent(eventId, linkId, outcome) { marks.push({ eventId, linkId, ...outcome }); },
  };
}

test('delivery posts each pending event in its channel and records the result', async () => {
  const store = fakeStore([ev(), ev({ eventId: 8, linkId: 'l2', channelId: '20000000000000002', kind: 'owner_changed' })]);
  const posts = [];
  const discord = { async sendToChannel(g, c, payload) { posts.push({ g, c, payload }); return { messageId: `m${posts.length}` }; } };
  const r = await createTeamEventsDelivery({ store, discord, guildId: G, webOrigin: ORIGIN }).tick();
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
  const r = await createTeamEventsDelivery({ store, discord, guildId: G, webOrigin: ORIGIN, log: (x) => logs.push(x) }).tick();
  assert.deepEqual(r, { teamEventsSent: 0, teamEventsFailed: 2 });
  assert.deepEqual(store.marks.map((m) => m.state), ['unknown', 'failed']);
  assert.equal(logs.length, 2);
});

test('each post is claimed before it is sent; a failed result write leaves it claimed (not resent) and goes on', async () => {
  const store = fakeStore([ev(), ev({ eventId: 8 })]);
  const order = [];
  const claim = store.claimTeamEvent;
  store.claimTeamEvent = async (id, l) => { order.push(`claim ${id}`); return claim(id, l); };
  store.markTeamEvent = async (id) => { order.push(`mark ${id}`); throw Object.assign(new Error('db down'), { code: 'ETIMEDOUT' }); };
  const discord = { async sendToChannel(g, c, p) { order.push('send'); return { messageId: 'm' }; } };
  const logs = [];
  const r = await createTeamEventsDelivery({ store, discord, guildId: G, webOrigin: ORIGIN, log: (x) => logs.push(x) }).tick();
  assert.deepEqual(order, ['claim 7', 'send', 'mark 7', 'claim 8', 'send', 'mark 8']);
  assert.deepEqual(r, { teamEventsSent: 2, teamEventsFailed: 0 });
  assert.deepEqual(logs.map((l) => l.ev), ['team_event.record_failed', 'team_event.record_failed']);
});

test('if the claim cannot be written, nothing is sent', async () => {
  const store = fakeStore([ev()]);
  store.claimTeamEvent = async () => { throw new Error('db down'); };
  let sent = 0;
  const discord = { async sendToChannel() { sent++; return { messageId: 'm' }; } };
  await assert.rejects(createTeamEventsDelivery({ store, discord, guildId: G, webOrigin: ORIGIN }).tick());
  assert.equal(sent, 0);
});

test('only this guild is asked for; an event someone else already claimed is skipped', async () => {
  const store = fakeStore([ev(), ev({ eventId: 8 })]);
  store.claimTeamEvent = async (id) => id !== 7;
  const posts = [];
  const discord = { async sendToChannel(g, c, p) { posts.push(p); return { messageId: 'm' }; } };
  const r = await createTeamEventsDelivery({ store, discord, guildId: G, webOrigin: ORIGIN }).tick();
  assert.deepEqual(store.guilds, [G]);
  assert.equal(posts.length, 1);
  assert.deepEqual(r, { teamEventsSent: 1, teamEventsFailed: 0 });
});

test('channel sender: a lookup error is a definite failure (retryable); a send error keeps its own outcome', async () => {
  const { createChannelSender } = await import('../src/discord.ts');
  const down = createChannelSender({ channels: { async fetch() { throw Object.assign(new Error('x'), { status: 503 }); } } });
  await assert.rejects(down.sendToChannel(G, '20000000000000001', { content: 'hi' }), (e) => e.outcome === 'failed');
  const other = createChannelSender({ channels: { async fetch() { return { guildId: '99999', send() {} }; } } });
  await assert.rejects(other.sendToChannel(G, '20000000000000001', { content: 'hi' }), (e) => e.outcome === 'failed' && e.code === 'bad_channel');
  const sent = [];
  const ok = createChannelSender({ channels: { async fetch() { return { guildId: G, async send(o) { sent.push(o); return { id: 'm1' }; } }; } } });
  assert.deepEqual(await ok.sendToChannel(G, '20000000000000001', { content: '@everyone hi' }), { messageId: 'm1' });
  assert.deepEqual(sent[0].allowedMentions, { parse: [] });
  const flaky = createChannelSender({ channels: { async fetch() { return { guildId: G, async send() { throw Object.assign(new Error('t'), { name: 'AbortError' }); } }; } } });
  await assert.rejects(flaky.sendToChannel(G, '20000000000000001', { content: 'hi' }), (e) => e.outcome === 'unknown');
});
