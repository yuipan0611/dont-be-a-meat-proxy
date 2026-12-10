import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinService, PIN_COMMAND, restShape } from '../src/chat-inbox/pin.ts';
import { COMMANDS, createRouter } from '../src/router.ts';

const TEAM = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
const id = (n: number) => String(800_000 + n);

function fakes({ linked = true, account = true, role = 'member' as string | null, status = 'posted' as 'posted' | 'already' | 'inbox' } = {}) {
  const pinned: any[] = [];
  const teams: any = {
    teamForChannel: async () => (linked ? { id: TEAM, name: '期末*專題' } : null),
    accountByDiscord: async () => (account ? { accountId: 'acc-1', isAdmin: false } : null),
    teamRole: async () => role,
  };
  const chat = { pinDiscord: async (a: any) => { pinned.push(a); return { status, itemId: 'item-1' }; } };
  return { pinned, service: createPinService({ chat, teams, webOrigin: 'https://hub.example.test' }) };
}

// discord.js Message-like object.
const djs = (extra: any = {}) => ({
  id: id(1), type: 0, content: '週五前交簡報\n記得放 demo 影片', createdTimestamp: Date.UTC(2026, 11, 10, 4, 0),
  author: { id: id(2), username: 'cat', globalName: '小貓A', bot: false }, member: { nickname: null },
  mentions: { users: new Map(), members: new Map() }, attachments: new Map(), ...extra,
});
const where = { guildId: id(9), channelId: id(8), userId: id(2) };

test('the pin command is a message context-menu command without a description', () => {
  const cmd = COMMANDS.find(c => c.name === PIN_COMMAND) as any;
  assert.equal(cmd.type, 3);
  assert.equal(cmd.description, undefined);
  assert.doesNotMatch(PIN_COMMAND, /\p{Extended_Pictographic}/u, 'Discord refuses emoji in command names');
});

test('restShape turns a discord.js message into the REST shape', () => {
  const m = restShape(djs());
  assert.equal(m.timestamp, '2026-12-10T04:00:00.000Z');
  assert.deepEqual(m.author, { id: id(2), username: 'cat', global_name: '小貓A', bot: false });
  const rest = { id: '1', type: 0, content: 'x', timestamp: '2026-12-10T04:00:00Z', author: { id: '2' } };
  assert.equal(restShape(rest), rest);
});

test('pin posts the message for a team member and links the board and inbox', async () => {
  const { pinned, service } = fakes();
  const r = await service.pin({ ...where, message: djs() });
  assert.match(r.content, /放上「期末\\\*專題」的白板了/);
  // The board link opens the board on the new note (#item=<note id>).
  assert.deepEqual((r as any).components[0].components.map((b: any) => b.url), [
    `https://hub.example.test/teams/${TEAM}/board#item=chat-item-1`, `https://hub.example.test/teams/${TEAM}/inbox`,
  ]);
  assert.equal(pinned.length, 1);
  assert.deepEqual([pinned[0].teamId, pinned[0].guildId, pinned[0].channelId, pinned[0].accountId], [TEAM, where.guildId, where.channelId, 'acc-1']);
  assert.equal(pinned[0].message.body, '週五前交簡報\n記得放 demo 影片');
  assert.equal(pinned[0].message.speaker, '小貓A');
});

test('pin refuses outside a linked channel, for strangers, and for bot messages', async () => {
  assert.match((await fakes().service.pin({ ...where, guildId: null, message: djs() })).content, /伺服器的頻道/);
  assert.match((await fakes({ linked: false }).service.pin({ ...where, message: djs() })).content, /link-team/);
  assert.match((await fakes({ account: false }).service.pin({ ...where, message: djs() })).content, /連結 Discord/);
  assert.match((await fakes({ role: null }).service.pin({ ...where, message: djs() })).content, /不是「期末\\\*專題」的組員/);
  const bot = fakes();
  assert.match((await bot.service.pin({ ...where, message: djs({ author: { id: '1', username: 'b', bot: true } }) })).content, /只能收錄組員講的話/);
  assert.equal(bot.pinned.length, 0);
  const already = await fakes({ status: 'already' }).service.pin({ ...where, message: djs() });
  assert.match(already.content, /已經在/);
  assert.equal((already as any).components[0].components[0].url, `https://hub.example.test/teams/${TEAM}/board#item=chat-item-1`);
  const inbox = await fakes({ status: 'inbox' }).service.pin({ ...where, message: djs() });
  assert.match(inbox.content, /收件匣最上面/);
  assert.equal((inbox as any).components[0].components[0].url, `https://hub.example.test/teams/${TEAM}/board`, 'no note yet, so no #item');
});

test('router sends the pin command to the pin service, privately', async () => {
  const { service } = fakes();
  const router = createRouter({ store: {}, connect: {}, assistant: {}, pins: service });
  const sent: any[] = [];
  const ix = {
    commandName: PIN_COMMAND, guildId: where.guildId, channelId: where.channelId, user: { id: where.userId }, id: '1', targetMessage: djs(),
    deferReply: async (o: any) => { sent.push(['defer', o.flags]); }, editReply: async (o: any) => { sent.push(['edit', o.content.slice(0, 2), !!o.components]); },
  };
  await router.handle(ix);
  assert.deepEqual(sent, [['defer', 64], ['edit', '放上', true]]);
  const off = createRouter({ store: {}, connect: {}, assistant: {} });
  const msgs: string[] = [];
  await off.handle({ ...ix, editReply: async (o: any) => { msgs.push(o.content); } });
  assert.match(msgs[0], /還沒打開/);
});
