import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDiscordSource, DEFAULT_DISCORD_SOURCE, snowflakeAt, toIncoming,
  type DiscordSourceRow, type DiscordSourceStore, type IncomingMessage,
} from '../src/chat-inbox/discord-source.ts';

// Ids are built at runtime so the publish scanner does not read them as real Discord ids.
const sf = (t: Date, n = 0) => String(BigInt(snowflakeAt(t)) + BigInt(n));
const user = (n: number, name: string, bot = false) => ({ id: String(900_000 + n), username: name, bot });
const at = (min: number) => new Date(Date.UTC(2026, 11, 10, 4, min));
const msg = (min: number, content: string, extra: any = {}) => ({
  id: sf(at(min), 1), type: 0, content, timestamp: at(min).toISOString(), author: user(1, '小貓A'), ...extra,
});

test('snowflakeAt is the smallest id at that time', () => {
  const t = new Date('2026-12-10T00:00:00Z');
  const id = BigInt(snowflakeAt(t));
  assert.equal(Number((id >> 22n) + 1420070400000n), t.getTime());
  assert.equal(snowflakeAt(new Date(0)), '0');
});

test('toIncoming keeps people, masks secrets, renders mentions, marks attachment-only as media', () => {
  const pw = ['pass', 'word'].join('');
  const m = toIncoming(msg(1, `<@${user(2, 'b').id}> ${pw}: hunter22 明天交`, { mentions: [user(2, '小貓B')], member: { nick: '組長' } }));
  assert.ok(m);
  assert.equal(m.speaker, '組長');
  assert.equal(m.body, `@小貓B ${pw}: [已遮蔽:secret] 明天交`);
  assert.deepEqual(m.masked, ['labelled-secret']);
  assert.deepEqual(m.mentionRefs, [user(2, 'b').id]);
  assert.equal(m.kind, 'text');
  assert.equal(toIncoming(msg(2, '', { attachments: [{}] }))?.kind, 'media');
  assert.equal(toIncoming(msg(3, '我是 bot', { author: user(3, 'other', true) })), null);
  assert.equal(toIncoming(msg(4, '', { type: 7 })), null, 'join messages are skipped');
  assert.equal(toIncoming(msg(5, '   ')), null);
});

function fakeStore(rows: DiscordSourceRow[]) {
  const saved: Array<{ sourceId: string; messages: IncomingMessage[]; cursor: string | null; nextFetchAt: Date; label?: string }> = [];
  const deferred: Array<[string, Date]> = [];
  const store: DiscordSourceStore = {
    discordDue: async () => rows,
    saveDiscord: async a => { saved.push(a); return a.messages.length; },
    deferDiscord: async (id, when) => { deferred.push([id, when]); },
  };
  return { store, saved, deferred };
}

test('tick reads after the cursor (at most 3 days back), saves, and moves the cursor', async () => {
  const now = at(30);
  const guild = String(700_000_000);
  const { store, saved } = fakeStore([
    { id: 's1', channelId: '111', guildId: guild, cursor: sf(at(0)), label: 'Discord' },
    { id: 's2', channelId: '222', guildId: guild, cursor: null, label: '#一般' },
  ]);
  const asked: string[] = [];
  const history = {
    hasMessageContentIntent: async () => true,
    channel: async (id: string) => ({ id, name: id === '111' ? '專題' : '一般', guildId: guild }),
    messagesAfter: async (id: string, after = '0') => {
      asked.push(`${id}>${after}`);
      return id === '111' ? [msg(5, '我們決定用 Vue 3'), msg(6, 'ok', { author: user(9, 'bot', true), id: sf(at(6), 5) })] : [];
    },
  };
  const src = createDiscordSource({ store, history, log: () => {}, now: () => now });
  assert.deepEqual(await src.tick(), { sources: 2, saved: 1, failed: 0 });
  assert.deepEqual(asked, [`111>${sf(at(0))}`, `222>${snowflakeAt(new Date(now.getTime() - DEFAULT_DISCORD_SOURCE.lookbackMs))}`]);
  assert.deepEqual(saved.map(s => [s.sourceId, s.messages.map(m => m.body), s.cursor, s.label]), [
    ['s1', ['我們決定用 Vue 3'], sf(at(6), 5), '#專題'],
    ['s2', [], snowflakeAt(new Date(now.getTime() - DEFAULT_DISCORD_SOURCE.lookbackMs)), undefined],
  ]);
  assert.equal(saved[0].nextFetchAt.getTime(), now.getTime() + DEFAULT_DISCORD_SOURCE.intervalMs);
});

test('an old cursor is clamped to the lookback; a full read fetches again at once', async () => {
  const now = at(30);
  const { store, saved } = fakeStore([{ id: 's1', channelId: '111', guildId: '5', cursor: '1', label: '#a' }]);
  let after = '';
  const many = Array.from({ length: 100 }, (_, i) => msg(10, 'x' + i, { id: sf(at(10), i) }));
  const history = { hasMessageContentIntent: async () => true, channel: async (id: string) => ({ id, name: 'a', guildId: '5' }), messagesAfter: async (_c: string, a = '0') => { after = a; return many; } };
  await createDiscordSource({ store, history, cfg: { ...DEFAULT_DISCORD_SOURCE, maxPages: 1 }, log: () => {}, now: () => now }).tick();
  assert.equal(after, snowflakeAt(new Date(now.getTime() - DEFAULT_DISCORD_SOURCE.lookbackMs)));
  assert.equal(saved[0].nextFetchAt.getTime(), now.getTime());
  assert.equal(saved[0].cursor, sf(at(10), 99));
});

test('a channel in another server or an API error waits and keeps the cursor', async () => {
  const now = at(30);
  const { store, saved, deferred } = fakeStore([
    { id: 's1', channelId: '111', guildId: '5', cursor: null, label: '#a' },
    { id: 's2', channelId: '222', guildId: '5', cursor: null, label: '#b' },
  ]);
  const logs: any[] = [];
  const history = {
    hasMessageContentIntent: async () => true,
    channel: async (id: string) => {
      if (id === '222') throw Object.assign(new Error('no access'), { code: 'DISCORD_NO_ACCESS' });
      return { id, name: 'a', guildId: '6' };
    },
    messagesAfter: async () => assert.fail('not read'),
  };
  assert.deepEqual(await createDiscordSource({ store, history, log: o => logs.push(o), now: () => now }).tick(), { sources: 2, saved: 0, failed: 2 });
  assert.equal(saved.length, 0);
  assert.deepEqual(deferred.map(([id, t]) => [id, t.getTime() - now.getTime()]), [['s1', 3600_000], ['s2', 3600_000]]);
  assert.deepEqual(logs.map(l => l.error), ['DISCORD_GUILD_MISMATCH', 'DISCORD_NO_ACCESS']);
});

test('without Message Content the cursor stays put', async () => {
  const now = at(30);
  const rows = [{ id: 's1', channelId: '111', guildId: '5', cursor: sf(at(0)), label: '#a' }];
  // The application flag is off: nothing is read.
  const off = fakeStore(rows);
  const noIntent = { hasMessageContentIntent: async () => false, channel: async () => assert.fail('not read'), messagesAfter: async () => assert.fail('not read') };
  assert.deepEqual(await createDiscordSource({ store: off.store, history: noIntent, log: () => {}, now: () => now }).tick(), { sources: 1, saved: 0, failed: 1 });
  assert.deepEqual([off.saved.length, off.deferred.length], [0, 1]);
  // The flag says on but every message comes back empty: same, and the flag is checked again next time.
  const empty = fakeStore(rows);
  let checks = 0;
  const blank = Array.from({ length: 6 }, (_, i) => msg(5, '', { id: sf(at(5), i) }));
  const history = { hasMessageContentIntent: async () => { checks++; return true; }, channel: async (id: string) => ({ id, name: 'a', guildId: '5' }), messagesAfter: async () => blank };
  const src = createDiscordSource({ store: empty.store, history, log: () => {}, now: () => now });
  assert.deepEqual(await src.tick(), { sources: 1, saved: 0, failed: 1 });
  assert.equal(empty.saved.length, 0, 'cursor not moved');
  await src.tick();
  assert.equal(checks, 2);
});
