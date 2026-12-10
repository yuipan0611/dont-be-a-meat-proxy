// Self-serve teams in Discord: /link-team, /unlink-team, and /board choosing the team's board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, EPHEMERAL } from '../src/router.ts';
import { createTeamsService, NEED_DISCORD_LINK, teamIdFrom } from '../src/teams.ts';
import { createMemoryStore } from './helpers/store-memory.ts';
import { createMemoryTeamStore } from './helpers/team-store-memory.ts';
import { fakeInteraction, seed, GUILD, YUI_DISCORD, STRANGER } from './helpers/fakes.ts';

const LEAD = '30000000000000001';
const MEMBER = '30000000000000002';
const ADMIN = '30000000000000003';
const CHANNEL = '40000000000000001';

function rig() {
  const teamStore = createMemoryTeamStore({
    accounts: [{ id: 'a-lead', display_name: '阿凱' }, { id: 'a-mem', display_name: '小美' }, { id: 'a-admin', display_name: 'Yui', is_admin: true }],
    identities: [
      { account_id: 'a-lead', provider: 'discord', subject: LEAD },
      { account_id: 'a-mem', provider: 'discord', subject: MEMBER },
      { account_id: 'a-admin', provider: 'discord', subject: ADMIN },
    ],
    teams: [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', name: '搜尋組' }, { id: 'aaaaaaaa-0000-4000-8000-000000000002', name: '生成組' }],
    members: [
      { team_id: 'aaaaaaaa-0000-4000-8000-000000000001', account_id: 'a-lead', role: 'owner' },
      { team_id: 'aaaaaaaa-0000-4000-8000-000000000001', account_id: 'a-mem', role: 'member' },
      { team_id: 'aaaaaaaa-0000-4000-8000-000000000002', account_id: 'a-mem', role: 'member' },
    ],
  });
  const teams = createTeamsService({ store: teamStore, webOrigin: 'https://hub.example.invalid' });
  const router = createRouter({ store: createMemoryStore(seed()), connect: {}, assistant: {}, boardUrl: 'https://hub.example.invalid/', teams });
  const run = async (cmd, opts = {}, who = {}) => {
    const ix = fakeInteraction(cmd, opts, { channelId: CHANNEL, ...who });
    await router.handle(ix);
    assert.equal(ix.log[0].flags, EPHEMERAL);
    return ix.log.find((x) => x.type === 'edit');
  };
  return { teamStore, run };
}

test('a team lead links the channel; then /board in that channel opens that team for anyone', async () => {
  const r = rig();
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000001' }, { userId: LEAD })).content, /好了！這個頻道現在是「搜尋組」的/);
  assert.equal(r.teamStore.db.links.length, 1);
  assert.equal(r.teamStore.db.links[0].linked_by, 'a-lead');
  const b = await r.run('board', {}, { userId: STRANGER });
  assert.match(b.content, /「搜尋組」/);
  assert.equal(b.components[0].components[0].url, 'https://hub.example.invalid/teams/aaaaaaaa-0000-4000-8000-000000000001/board');
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000001' }, { userId: LEAD })).content, /本來就是/);
});

test('only the lead or the admin may link/unlink; unknown Discord accounts are told how to link', async () => {
  const r = rig();
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000001' }, { userId: MEMBER })).content, /只有這個小組的組長/);
  assert.equal((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000001' }, { userId: STRANGER })).content, NEED_DISCORD_LINK);
  assert.equal(r.teamStore.db.links.length, 0);
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000002' }, { userId: ADMIN })).content, /「生成組」/);
  assert.match((await r.run('unlink-team', {}, { userId: MEMBER })).content, /只有這個小組的組長/);
  assert.match((await r.run('unlink-team', {}, { userId: ADMIN })).content, /解除綁定/);
  assert.match((await r.run('unlink-team', {}, { userId: ADMIN })).content, /還沒有綁定/);
});

test('bad or unknown team ids and DMs get plain answers', async () => {
  const r = rig();
  assert.match((await r.run('link-team', { team: 'abc' }, { userId: LEAD })).content, /格式不對/);
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000009' }, { userId: LEAD })).content, /找不到/);
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000001' }, { userId: LEAD, guildId: null })).content, /頻道裡/);
});

test('/board without a channel link uses the person\'s own teams, else falls back to the Hub board', async () => {
  const r = rig();
  const one = await r.run('board', {}, { userId: LEAD });
  assert.match(one.content, /「搜尋組」的白板/);
  const two = await r.run('board', {}, { userId: MEMBER });
  assert.match(two.content, /你在 2 個小組裡/);
  assert.deepEqual(two.components[0].components.map((c) => c.url).sort(), ['https://hub.example.invalid/teams/aaaaaaaa-0000-4000-8000-000000000001/board', 'https://hub.example.invalid/teams/aaaaaaaa-0000-4000-8000-000000000002/board']);
  const legacy = await r.run('board', {}, { userId: YUI_DISCORD });
  assert.match(legacy.content, /^YUI，白板在這裡/);
});

test("the lead of another team can't take over a linked channel; someone who manages both can", async () => {
  const r = rig();
  r.teamStore.db.members.push({ team_id: 'aaaaaaaa-0000-4000-8000-000000000002', account_id: 'a-mem', role: 'owner' });
  r.teamStore.db.members.splice(r.teamStore.db.members.findIndex((m) => m.team_id === 'aaaaaaaa-0000-4000-8000-000000000002' && m.role === 'member'), 1);
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000001' }, { userId: LEAD })).content, /「搜尋組」/);
  // 小美 leads 生成組 but is only a member of 搜尋組.
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000002' }, { userId: MEMBER })).content, /已經綁給「搜尋組」了.*\/unlink-team/);
  assert.equal(r.teamStore.db.links[0].team_id, 'aaaaaaaa-0000-4000-8000-000000000001');
  // The admin manages both, so a move is fine and says what it replaced.
  assert.match((await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000002' }, { userId: ADMIN })).content, /「生成組」的（原本綁的「搜尋組」已經換掉了）/);
  assert.equal(r.teamStore.db.links[0].team_id, 'aaaaaaaa-0000-4000-8000-000000000002');
});

test('a link that changed between the check and the write is not overwritten', async () => {
  const r = rig();
  const real = r.teamStore.teamForChannel;
  r.teamStore.teamForChannel = async () => null; // the check saw no link…
  r.teamStore.db.links.push({ team_id: 'aaaaaaaa-0000-4000-8000-000000000002', guild_id: GUILD, channel_id: CHANNEL }); // …but one appeared
  const reply = (await r.run('link-team', { team: 'aaaaaaaa-0000-4000-8000-000000000001' }, { userId: LEAD })).content;
  r.teamStore.teamForChannel = real;
  assert.match(reply, /同時改了/);
  assert.equal(r.teamStore.db.links[0].team_id, 'aaaaaaaa-0000-4000-8000-000000000002');
});

test('/link-team takes the whole team page URL too, and still refuses text without a team id', async () => {
  const r = rig();
  const url = 'https://hub.example.invalid/teams/AAAAAAAA-0000-4000-8000-000000000001/board?layout=canvas';
  assert.match((await r.run('link-team', { team: url }, { userId: LEAD })).content, /好了！這個頻道現在是「搜尋組」的/);
  assert.match((await r.run('link-team', { team: '搜尋組' }, { userId: LEAD })).content, /格式不對/);
  // A UUID in the host or query is never taken as the team; only the segment after /teams/ is.
  const tricky = 'https://aaaaaaaa-0000-4000-8000-000000000002.example.invalid/teams/aaaaaaaa-0000-4000-8000-000000000001/board';
  assert.equal(teamIdFrom(tricky), 'aaaaaaaa-0000-4000-8000-000000000001');
  assert.equal(teamIdFrom('/teams/aaaaaaaa-0000-4000-8000-000000000001'), 'aaaaaaaa-0000-4000-8000-000000000001');
  assert.equal(teamIdFrom('https://x.example.invalid/board?team=aaaaaaaa-0000-4000-8000-000000000001'), null);
});
