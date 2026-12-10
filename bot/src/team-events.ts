// team-events.ts — post what happens in a self-serve team (someone joined or left, a new lead, a GitHub
// repo linked) to the Discord channels linked to that team, in yui貓's plain voice (persona v0.3).
//
// Events come from database triggers (migration 20261210000200_team_events.sql), so the Web App needs no
// change. Each event goes once to each linked channel; a channel only gets events from after it was linked.

import { catLine, pickMood, type Mood } from './persona.ts';
import { boardButton, escapeDiscord, type DiscordPayload } from './notify-format.ts';
import { teamBoardUrl } from './teams.ts';
import type { PendingTeamEvent, TeamStore } from './store-teams.ts';
import { noopLog, type Log } from './types.ts';

export interface ChannelSender {
  sendToChannel(guildId: string, channelId: string, payload: DiscordPayload): Promise<{ messageId: string }>;
}

const BATCH = 20;

/** First sentence says what happened and what (if anything) to do; then one small cat line. */
export function renderTeamEvent(e: PendingTeamEvent, { webOrigin }: { webOrigin: string }): DiscordPayload {
  const team = `「${escapeDiscord(e.teamName)}」`;
  const who = e.actorName ? escapeDiscord(e.actorName) : '一位組員';
  const repo = e.repo ? `\`${e.repo.replace(/`/g, '')}\`` : 'GitHub repo';
  let text: string;
  let mood: Mood;
  switch (e.kind) {
    case 'member_joined':
      text = `${team}來了新夥伴：${who}！大家打個招呼吧。`; mood = pickMood(['proud']); break;
    case 'member_left':
      text = `${who} 離開了${team}。如果手上還有沒做完的事，記得在白板上交接一下。`; mood = pickMood(['worried']); break;
    case 'owner_changed':
      text = `${team}現在由 ${who} 當組長。之後要綁頻道、換邀請連結，都找 ${who}。`; mood = pickMood(['focused']); break;
    case 'repo_linked':
      text = `${team}接上了 ${repo}，白板上的 Git 樹會跟著它更新。`; mood = pickMood(['proud']); break;
    case 'repo_unlinked':
      text = `${team}先和 ${repo} 斷開了，白板上暫時看不到 Git 樹。`; mood = pickMood(['attentive']); break;
    default:
      text = `${team}有一些變動，去白板上看看吧。`; mood = 'attentive';
  }
  const content = `${text}\n${catLine(mood, e.eventId)}`;
  const components = boardButton(teamBoardUrl(webOrigin, e.teamId));
  return components ? { content, components } : { content };
}

export function createTeamEventsDelivery({ store, discord, webOrigin, guildId, log = noopLog }:
  { store: TeamStore; discord: ChannelSender; webOrigin: string; guildId: string; log?: Log }) {
  new URL(webOrigin); // fail fast on a bad origin
  async function tick(): Promise<{ teamEventsSent: number; teamEventsFailed: number }> {
    let sent = 0;
    let failed = 0;
    // Only this bot's guild: other group bots share the database and post their own channels.
    for (const e of await store.pendingTeamEvents(BATCH, guildId)) {
      // Claim first: a database error here means nothing was posted, so stop and try next tick.
      if (!(await store.claimTeamEvent(e.eventId, e.linkId))) continue;
      let result: { state: 'sent'; messageId: string } | { state: 'failed' | 'unknown'; error: string };
      try {
        const { messageId } = await discord.sendToChannel(e.guildId, e.channelId, renderTeamEvent(e, { webOrigin }));
        result = { state: 'sent', messageId };
        sent++;
      } catch (err) {
        // 'unknown' = the message may be in the channel already; never post it twice.
        const state = err?.outcome === 'failed' ? 'failed' : 'unknown';
        result = { state, error: err?.message ?? String(err) };
        log({ ev: 'team_event.send_failed', event: e.eventId, channel: e.channelId, outcome: state, code: err?.code });
        failed++;
      }
      // Recording the result is separate from sending: if this write fails the row stays 'unknown' (never resent).
      try { await store.markTeamEvent(e.eventId, e.linkId, result); }
      catch (err) { log({ ev: 'team_event.record_failed', event: e.eventId, channel: e.channelId, state: result.state, error: err?.code ?? err?.message }); }
    }
    return { teamEventsSent: sent, teamEventsFailed: failed };
  }
  return { tick };
}
