// router.ts — slash command and button handling (API-05, SR-AST-03/05, SR-TASK-01~05, FR-22).
//
// Every command defers EPHEMERALLY first (Discord's 3-second limit), then checks membership.
// Non-members get one fixed refusal and nothing else (no project content, no hint of data).
// The interaction object only needs: commandName, user.id, guildId, id, options.get*(),
// deferReply(), editReply(), followUp() — discord.js ChatInputCommandInteraction satisfies it.
// Button interactions for task confirmation/cancellation route to handleButton().

import { noopLog, type Log } from './types.ts';
import type { createDecisionsManager } from './decisions.ts';
import type { createTaskService } from './task.ts';

type DecisionsManager = ReturnType<typeof createDecisionsManager>;
type TaskService = ReturnType<typeof createTaskService>;
import { splitMessage } from './message-split.ts';
import { boardButton, escapeDiscord } from './notify-format.ts';
import type { TeamsService } from './teams.ts';
import { PIN_COMMAND, type PinService } from './chat-inbox/pin.ts';
import { renderTaskPrompt, createTaskComponents, TASK_CONFIRM_PREFIX, TASK_CANCEL_PREFIX } from './task.ts';

export const EPHEMERAL = 64; // MessageFlags.Ephemeral
export const NOT_MEMBER = '你不是這個專案的成員，無法使用這個指令。';
const NO_MENTIONS = { parse: [] };

export const COMMANDS = Object.freeze([
  {
    name: 'connect', description: '取得這台裝置接上 nekonode 的設定（只有你看得到）',
    options: [
      { type: 3, name: 'platform', description: '裝置平台', required: true, choices: [
        { name: 'Mac', value: 'macos' }, { name: 'Windows', value: 'windows' }, { name: 'Linux', value: 'linux' }] },
      { type: 3, name: 'device', description: '裝置名稱，例：Windows 桌機', required: false, max_length: 40 },
    ],
  },
  {
    name: 'revoke', description: '撤銷一把裝置 token（其他裝置不受影響）',
    options: [{ type: 3, name: 'token_id', description: '例：tok_0123abcd…', required: true, max_length: 40 }],
  },
  {
    name: 'status', description: '問專案助理進度（預設只有你看得到）',
    options: [
      { type: 3, name: 'question', description: '例：現在做到哪', required: true, max_length: 500 },
      { type: 5, name: 'public', description: '把回答公開到這個頻道（預設否）', required: false },
    ],
  },
  {
    name: 'help', description: 'yui貓 可以幫你做什麼（只有你看得到）',
  },
  {
    name: 'board', description: '打開團隊白板（只有你看得到）',
  },
  {
    name: 'link-team', description: '把這個頻道綁到你的小組（組長用）',
    options: [{ type: 3, name: 'team', description: '貼 Web App 小組頁的網址，或網址裡 /teams/ 後面那一串', required: true, max_length: 300 }],
  },
  {
    name: 'unlink-team', description: '解除這個頻道和小組的綁定（組長用）',
  },
  // 訊息右鍵選單（type 3 = MESSAGE）：把那則訊息直接放上小組白板（聊天收件匣 📌）。
  { type: 3, name: PIN_COMMAND },
  {
    name: 'task', description: '建立 GitHub Issue 任務並同步至 nekonode',
    options: [
      { type: 3, name: 'title', description: '任務標題', required: true, max_length: 200 },
      { type: 3, name: 'repo', description: 'GitHub repo（例：owner/repo，預設為專案 repo）', required: false, max_length: 100 },
      { type: 3, name: 'body', description: '任務內容說明', required: false, max_length: 2000 },
      { type: 3, name: 'assignee', description: '指派 agent 或成員', required: false, max_length: 40 },
    ],
  },
]);

/** /help text: plain language for beginners, no system words (persona v0.3). */
export const HELP_TEXT = [
  '喵，我是 yui貓，團隊的小黑貓助手。我會在 Discord 幫你做這些事：',
  '• `/status`：問我專案現在做到哪。回答只有你看得到，想分享再選公開。',
  '• `/board`：給你團隊白板的連結。大部分的事都在白板上看、在白板上做。',
  '• `/link-team`、`/unlink-team`：組長把這個頻道綁到小組，之後這裡的 `/board` 就會開這組的白板。',
  '• `/task`：開一個新任務（GitHub Issue），我會先讓你確認一次才送出。',
  '• 📌 對訊息按右鍵 →「應用程式」→「放上白板」：把那句話直接貼到小組白板上（頻道要先綁定小組）。',
  '• `/connect`：讓你的電腦接上團隊的 Hub。只在第一次設定時用。',
  '• `/revoke`：停用一把裝置鑰匙，例如電腦不見了的時候。',
  '有人交接、求助，或要你拍板的時候，我會私訊你。（尾巴輕輕搖）',
].join('\n');

export function createRouter({ store, connect, assistant, decisions = null, taskService = null, boardUrl = null, teams = null, pins = null, log = noopLog }: {
  store: any;
  connect: any;
  assistant: any;
  decisions?: DecisionsManager | null;
  taskService?: TaskService | null;
  boardUrl?: string | null;
  teams?: TeamsService | null;
  pins?: PinService | null;
  log?: Log;
}) {
  async function handleButton(ix) {
    const customId = String(ix.customId ?? '');
    const userId = String(ix.user.id);

    if (customId.startsWith('decision:')) {
      if (decisions) return decisions.handleButton(ix);
      return;
    }

    if (customId.startsWith(TASK_CANCEL_PREFIX)) {
      const actionId = customId.slice(TASK_CANCEL_PREFIX.length);
      const res = await taskService?.cancelTask({ actionId, userId });
      if (!res) return;
      if (res.forbidden) {
        if (ix.reply) await ix.reply({ content: res.message, flags: EPHEMERAL });
        return;
      }
      if (ix.update) await ix.update({ content: res.message, components: [], allowedMentions: NO_MENTIONS });
      else if (ix.editReply) await ix.editReply({ content: res.message, components: [], allowedMentions: NO_MENTIONS });
      return;
    }

    if (customId.startsWith(TASK_CONFIRM_PREFIX)) {
      const actionId = customId.slice(TASK_CONFIRM_PREFIX.length);
      const pendingTask = taskService?.getPending(actionId);
      if (pendingTask && pendingTask.creatorDiscordId !== userId) {
        if (ix.reply) await ix.reply({ content: '只有發起人能確認此任務。', flags: EPHEMERAL });
        return;
      }
      if (ix.deferUpdate) await ix.deferUpdate();
      const res: { forbidden?: boolean; privateReply?: boolean; message: string } | undefined =
        await taskService?.confirmTask({ actionId, userId, guildId: ix.guildId });
      if (!res) return;
      if (res.forbidden || res.privateReply) {
        const refusal = { content: res.message, flags: EPHEMERAL, allowedMentions: NO_MENTIONS };
        if (ix.deferUpdate) await ix.followUp(refusal);
        else if (ix.reply) await ix.reply(refusal);
        return;
      }
      if (ix.editReply) await ix.editReply({ content: res.message, components: [], allowedMentions: NO_MENTIONS });
      else if (ix.update) await ix.update({ content: res.message, components: [], allowedMentions: NO_MENTIONS });
      return;
    }

    if (decisions) return decisions.handleButton(ix);
  }

  async function handle(ix) {
    if (ix.isButton?.() || (typeof ix.customId === 'string' && (ix.customId.startsWith(TASK_CONFIRM_PREFIX) || ix.customId.startsWith(TASK_CANCEL_PREFIX) || ix.customId.startsWith('decision:')))) {
      return handleButton(ix);
    }
    if (!['connect', 'revoke', 'status', 'task', 'help', 'board', 'link-team', 'unlink-team', PIN_COMMAND].includes(ix.commandName)) return;
    await ix.deferReply({ flags: EPHEMERAL });
    const reply = (content, extra = {}) => ix.editReply({ content, allowedMentions: NO_MENTIONS, ...extra });
    if (ix.commandName === PIN_COMMAND) {
      if (!pins) return reply('聊天收件匣還沒打開，請找 operator。');
      try {
        const r = await pins.pin({ guildId: ix.guildId ? String(ix.guildId) : null, channelId: ix.channelId ? String(ix.channelId) : null,
          userId: String(ix.user.id), message: ix.targetMessage });
        return reply(r.content, r.components ? { components: r.components } : {});
      } catch (e) {
        log({ ev: 'router.error', cmd: 'pin', error: e.code ?? e.message });
        return reply('放上白板失敗，請稍後再試；持續失敗請找 operator。');
      }
    }
    // /help carries no project content, so anyone in the server may read it.
    if (ix.commandName === 'help') return reply(HELP_TEXT);
    // Self-serve teams: people are known by the Discord identity they linked in the Web App, not by
    // the Mail group's member list, so these run before the group membership check.
    const where = { guildId: ix.guildId ? String(ix.guildId) : null, channelId: ix.channelId ? String(ix.channelId) : null, userId: String(ix.user.id) };
    if (ix.commandName === 'link-team' || ix.commandName === 'unlink-team') {
      if (!teams) return reply('小組功能還沒設定好，請找 operator。');
      try {
        const text = ix.commandName === 'link-team'
          ? await teams.link({ ...where, teamId: ix.options.getString('team') ?? '' })
          : await teams.unlink(where);
        return reply(text);
      } catch (e) {
        log({ ev: 'router.error', cmd: ix.commandName, error: e.code ?? e.message });
        return reply('處理失敗，請稍後再試；持續失敗請找 operator。');
      }
    }
    if (ix.commandName === 'board' && teams) {
      try {
        const r = await teams.board(where);
        if (r) return reply(r.content, { components: r.components });
      } catch (e) {
        log({ ev: 'router.error', cmd: 'board.teams', error: e.code ?? e.message });
      }
    }
    try {
      const userId = String(ix.user.id);
      const actorId = 'discord:' + userId;
      const member = ix.guildId ? await store.findMemberByDiscord(String(ix.guildId), userId) : null;
      if (!member) {
        await store.audit({ groupId: null, actorType: 'member', actorId, action: `discord.${ix.commandName}.denied`, requestId: String(ix.id), details: { reason: 'not_member' } });
        return reply(NOT_MEMBER);
      }
      const requestId = String(ix.id);
      if (ix.commandName === 'connect') {
        const r = await connect.connect({ member, platform: ix.options.getString('platform'), label: ix.options.getString('device'), requestId, actorId });
        return reply(r.text);
      }
      if (ix.commandName === 'board') {
        const components = boardButton(boardUrl);
        if (!components) return reply('白板的網址還沒設定好，請找 operator。');
        const who = member.displayName ? `${escapeDiscord(member.displayName)}，` : '';
        return reply(`${who}白板在這裡，點下面的按鈕就能打開。（把連結叼給你）`, { components });
      }
      if (ix.commandName === 'revoke') {
        const tokenId = String(ix.options.getString('token_id') ?? '').trim();
        if (!/^tok_[a-z0-9]{8,32}$/.test(tokenId)) return reply('token ID 格式不對（例：tok_0123abcd…）。');
        const r = await connect.revoke({ member, tokenId, requestId, actorId });
        return reply(r.text);
      }
      if (ix.commandName === 'status') {
        const r = await assistant.answer({ groupId: member.groupId, question: ix.options.getString('question') ?? '' });
        await store.audit({ groupId: member.groupId, actorType: 'member', actorId, action: 'discord.status', requestId, details: { kind: r.kind, citations: r.citations ?? [] } });
        const [first, ...more] = splitMessage(r.text);
        await reply(first);
        for (const part of more) await ix.followUp({ content: part, flags: EPHEMERAL, allowedMentions: NO_MENTIONS });
        if (ix.options.getBoolean('public') === true && r.kind === 'answer') {
          for (const part of splitMessage(`<@${userId}> 選擇公開的 /status 回答：\n${r.text}`)) {
            await ix.followUp({ content: part, allowedMentions: NO_MENTIONS });
          }
        }
        return;
      }
      if (ix.commandName === 'task') {
        const title = ix.options.getString('title');
        const repo = ix.options.getString('repo');
        const body = ix.options.getString('body');
        const assignee = ix.options.getString('assignee');
        if (!taskService) return reply('建任務功能還沒設定好，請找 operator。');
        const staged = taskService.stageTask({
          member,
          creatorDiscordId: userId,
          guildId: ix.guildId,
          title,
          repo,
          body,
          assignee,
        });
        if (!staged.ok) {
          return reply(staged.message);
        }
        const prompt = renderTaskPrompt({ title: staged.title, repo: staged.repo, body: staged.body });
        const components = createTaskComponents(staged.actionId);
        return reply(prompt, { components });
      }
    } catch (e) {
      log({ ev: 'router.error', cmd: ix.commandName, error: e.code ?? e.message });
      return reply('處理失敗，請稍後再試；持續失敗請找 operator。');
    }
  }
  return { handle, handleButton };
}
