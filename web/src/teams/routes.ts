import { randomBytes } from 'node:crypto';
import { readForm } from '../auth/routes.ts';
import { AccountError } from '../auth/store.ts';
import { boardPage, chatInboxPage } from '../git-board-page.ts';
import { createGitBoard } from '../../git-board/server.ts';
import { agentCreatedPage, directoryPage, invitationCreatedPage, joinPage, settingsPage, teamPage } from './pages.ts';
import { tokenDigest, uuid, validInviteCode } from './store.ts';
import { singleBoard, teamDestination } from './navigation.ts';
import { createChatInboxRoutes } from '../chat-inbox/routes.ts';

function redirect(res, path) {
  res.writeHead(303, { Location: path });
  res.end();
}

function fail(status, message) {
  throw new AccountError(status, message);
}

export function createTeamRoutes({ teams, auth, origin, chatInbox = null }) {
  const changes = new Map<string, Set<() => void>>();
  const chatRoutes = chatInbox ? createChatInboxRoutes({ teams, chat: chatInbox, auth, origin }) : null;
  async function publicRoute(req, res, url) {
    const path = url.pathname;
    const head = req.method === 'HEAD';
    const post = req.method === 'POST';
    if (post && (req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site')) {
      fail(403, '請從這個網站送出操作。');
    }
    const token = auth.teamToken(req);
    const account = await teams.session(token);
    const joinMatch = /^\/j\/([^/]+)$/.exec(path);
    if (joinMatch) {
      const code = joinMatch[1];
      if (!validInviteCode(code)) fail(404, '邀請連結無效或已到期。');
      const invite = await teams.inviteInfo(code);
      if (!invite) fail(404, '邀請連結無效或已到期。');
      if (!post) return joinPage(res, { account, invite, code, auth, head, cancelled: url.searchParams.has('cancelled') });
      if (!account) fail(401, '請先登入，再確認加入。');
      const id = await teams.join(token, code);
      if (!id) fail(404, '邀請連結無效或已到期。');
      return redirect(res, '/teams/' + id + '/board');
    }
    if (path === '/teams' && !post) {
      const groups = account ? await teams.list(token) : [];
      const board = singleBoard(groups);
      if (board && !url.search) return redirect(res, board);
      return directoryPage(res, {
        account, teams: groups, auth, head, cancelled: url.searchParams.has('cancelled'),
        returnTo: teamDestination(url.searchParams.get('returnTo')) || (url.searchParams.get('view') === 'all' ? '/teams?view=all' : ''),
        renamed: url.searchParams.has('renamed'),
        identities: account ? await teams.identities(token) : [],
        linkStatus: url.searchParams.get('link'), unlinked: url.searchParams.has('unlinked'),
      });
    }
    if (path === '/teams/logout' && post) {
      await teams.endSession(token);
      res.setHeader('Set-Cookie', auth.clearTeamCookie());
      return redirect(res, '/teams');
    }
    if (!account) {
      if (!post) {
        const target = teamDestination(path + url.search) || teamDestination(path);
        return redirect(res, target ? '/teams?returnTo=' + encodeURIComponent(target) : '/teams');
      }
      fail(401, '請先登入。');
    }
    if (path === '/teams/name' && post) {
      const form = await readForm(req);
      const name = form.get('name')?.trim();
      if (!name || Array.from(name).length > 40 || /[\x00-\x1f\x7f]/.test(name)) {
        fail(400, '請輸入 1 到 40 字的名字，再送出。');
      }
      if (!await teams.rename(token, name)) fail(401, '登入已到期。請重新登入。');
      return redirect(res, '/teams?renamed=1');
    }
    if (path === '/teams/unlink' && post) {
      const form = await readForm(req);
      const provider = form.get('provider');
      if (!['google', 'github', 'discord'].includes(provider)) fail(400, '找不到這個登入方式。');
      if (!await teams.unlinkIdentity(token, provider)) fail(404, '這個登入方式沒有連結在你的帳號上。');
      return redirect(res, '/teams?unlinked=1');
    }
    if (path === '/teams' && post) {
      const form = await readForm(req);
      const name = form.get('name')?.trim();
      const key = form.get('request');
      if (!name || Array.from(name).length > 80 || /[\x00-\x1f\x7f]/.test(name) || !uuid.test(key ?? '')) {
        fail(400, '請輸入 1 到 80 字的小組名稱，再送出。');
      }
      const id = await teams.create(token, name, key);
      if (!id) fail(401, '登入已到期。請重新登入。');
      return redirect(res, '/teams/' + id + '/board');
    }
    const [, id, action, inviteId] = /^\/teams\/([0-9a-f-]+)(?:\/(board|inbox|invites|agents|members)(?:\/([0-9a-f-]+)\/revoke)?)?$/.exec(path) ?? [];
    if (!uuid.test(id ?? '')) fail(404, '找不到這個小組。');
    const team = await teams.get(token, id);
    if (!team) fail(404, '找不到這個小組。');
    if (action === 'board' && !inviteId && !post) {
      return boardPage(res, head, {
        team, viewScope: tokenDigest(team.id + ':' + team.member_id),
        classic: url.searchParams.get('layout') === 'classic', chatInbox: Boolean(chatRoutes),
      });
    }
    if (action === 'inbox' && !inviteId && !post) {
      if (!chatRoutes) fail(404, '找不到這個頁面。');
      return chatInboxPage(res, head, { team });
    }
    if (!action && !post) {
      const [members, invites, agents] = await Promise.all([
        teams.members(token, id), team.role === 'owner' ? teams.invites(token, id) : [], teams.agents(token, id),
      ]);
      return settingsPage(res, { account, team, members, invites, agents, head, joined: url.searchParams.has('joined') });
    }
    if (action === 'invites' && post) {
      if (team.role !== 'owner') fail(403, '只有這一組的管理員可以管理邀請。');
      if (inviteId) {
        if (!uuid.test(inviteId) || !await teams.revoke(token, id, inviteId)) fail(404, '找不到這筆邀請。');
        return redirect(res, '/teams/' + id);
      }
      const code = randomBytes(16).toString('base64url');
      const expiresAt = await teams.issue(token, id, code);
      if (!expiresAt) fail(403, '只有這一組的管理員可以管理邀請。');
      return invitationCreatedPage(res, { account, team, url: origin + '/j/' + code, expiresAt });
    }
    if (action === 'members' && inviteId && post) {
      if (team.role !== 'owner') fail(403, '只有這一組的管理員可以移除組員。');
      if (!uuid.test(inviteId) || !await teams.removeMember(token, id, inviteId)) fail(404, '找不到可移除的組員。');
      return redirect(res, '/teams/' + id);
    }
    if (action === 'agents' && post) {
      if (inviteId) {
        if (!uuid.test(inviteId) || !await teams.revokeAgent(token, id, inviteId)) fail(404, '找不到可管理的 Agent。');
        return redirect(res, '/teams/' + id);
      }
      const form = await readForm(req);
      const name = form.get('name')?.trim();
      if (!name || !/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(name)) {
        fail(400, 'Agent 名稱限 3 到 32 個英數字、連字號或底線，並以英文字母開頭。');
      }
      if (['hubbot', 'hubclock', 'memorybridge', 'hubguide'].includes(name.toLowerCase())) {
        fail(400, '這個名稱由系統保留。請換一個名稱。');
      }
      const agentToken = 'paw_' + randomBytes(32).toString('base64url');
      const expiresAt = await teams.registerAgent(token, id, name, agentToken);
      if (!expiresAt) fail(403, '目前無法為這一組註冊 Agent。');
      return agentCreatedPage(res, {
        account, team, name, agentToken, expiresAt, endpoint: origin + '/api/teams/' + id + '/git-boards/main',
      });
    }
    fail(404, '找不到這個頁面。');
  }

  return {
    async page(req, res, url) {
      try {
        return await publicRoute(req, res, url);
      } catch (error) {
        const status = error.code === 'P4290' ? 429 : error.code === '23505' && error.constraint === 'pawprint_agents_active_name' ? 409 : error instanceof AccountError ? error.status : 503;
        const message = status === 409 ? '這組已有同名 Agent。請換一個名稱。' : status === 429 ? '目前已達建立數量上限，請稍後再試。' : status === 503 ? '服務暫時無法使用，請稍後再試。' : error.message;
        return teamPage(res, message, '<a href="/teams?view=all">返回我的小組</a>', { status, head: req.method === 'HEAD' });
      }
    },
    async board(req, res, url, send) {
      if (chatRoutes?.matches(url)) return chatRoutes.handle(req, res, url, send);
      const [, id, suffix] = /^\/api\/teams\/([0-9a-f-]+)(\/git-boards\/main(?:\/(?:ops|events|git|git\/sync))?)$/.exec(url.pathname) ?? [];
      if (!uuid.test(id ?? '')) return send(res, 404, { error: '找不到白板。' });
      const downstream = new URL(url);
      downstream.pathname = '/api' + suffix;
      if (req.headers.authorization !== undefined) {
        const credential = /^Bearer (paw_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization)?.[1];
        if (!credential) return send(res, 401, { error: 'Agent 憑證無效。' });
        const digest = tokenDigest(credential);
        const agent = await teams.agent(digest, id);
        if (!agent) return send(res, 401, { error: 'Agent 憑證無效。' });
        const handle = createGitBoard({
          groupId: id, origin, changes, store: teams.board(digest, id),
          authenticateAgent: () => ({
            kind: 'agent', group_id: id, member_id: 'agent:' + agent.id, display_name: 'Agent · ' + agent.name,
            boardIds: ['main'], scopes: ['read', 'write', 'reply'],
          }),
        });
        return handle(req, res, downstream, null);
      }
      if (req.method === 'POST' && req.headers.origin !== origin) {
        return send(res, 403, { error: '請從這個網站送出操作。' });
      }
      const token = auth.teamToken(req);
      const account = await teams.session(token);
      if (!account) return send(res, 401, { error: '請先登入。' });
      const team = await teams.get(token, id);
      if (!team) return send(res, 404, { error: '找不到白板。' });
      const handle = createGitBoard({
        groupId: id, origin, changes, store: teams.board(token, id), allowOwnerUpload: true,
      });
      return handle(req, res, downstream, { ...team, group_id: id });
    },
  };
}
