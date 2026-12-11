import { AccountError } from '../auth/store.ts';
import { readForm } from '../auth/routes.ts';
import { mailId, uuid } from './service.ts';
import { assistantPage, chatPage, dashboard, decisionsPage, html, itemPage, notificationsPage, tasksPage } from './pages.ts';

export const workspacePages = new Set(['/', '/chat', '/tasks', '/decisions', '/status', '/notifications', '/architecture']);

export function createProjectRoutes({ pm, data, auth, origin, groupId, send }) {
  const reads = { dashboard: 'dashboard', tasks: 'listTasks', decisions: 'listDecisions', notifications: 'notifications', chat: 'conversations' };
  const writes = {
    tasks: ['createTask', 201], decisions: ['createDecision', 201], status: ['ask', 200],
    'tasks/retry': ['retryTask', 200], 'notifications/read': ['markRead', 200], 'discord-dm': ['setDiscord', 200], 'chat/send': ['send', 201],
  };
  return {
    async api(req, res, url) {
      const path = url.pathname.slice('/api/pm/'.length);
      try {
        const member = await auth.session(req);
        if (!member) throw new AccountError(401, '請先登入；若資格已撤銷請聯絡負責人。');
        if (url.searchParams.has('group_id')) throw new AccountError(403, '此工作台只管理登入的組別。');
        if (req.method === 'GET' && path === 'chat/thread') {
          return send(res, 200, await pm.thread(member, url.searchParams.get('peer')));
        }
        if (req.method === 'GET' && Object.hasOwn(reads, path)) {
          return send(res, 200, await pm[reads[path]](member, url.searchParams));
        }
        if (req.method !== 'POST') throw new AccountError(405, '請使用工作台表單送出操作。');
        if (req.headers.origin !== origin) throw new AccountError(403, '來源無效。');
        auth.rate(member, 'project-write', 60);
        if (path === 'status') auth.rate(member, 'project-assistant', 12);
        const form = await readForm(req, 48 * 1024);
        if (form.has('group_id')) throw new AccountError(403, '此工作台只管理登入的組別。');
        if (Object.hasOwn(writes, path)) {
          const [action, status] = writes[path];
          const result = await pm[action](member, form);
          return send(res, result?.kind === 'quota' ? 429 : status, result);
        }
        const [kind, id, extra] = path.split('/');
        if (!extra && id && kind === 'tasks' && uuid.test(id)) return send(res, 200, await pm.changeTask(member, id, form));
        if (!extra && id && kind === 'decisions' && mailId.test(id)) return send(res, 200, await pm.decide(member, id, form));
        return send(res, 404, { error: '找不到此頁面。' });
      } catch (error) {
        const expected = error instanceof AccountError;
        const status = expected ? error.status : 503;
        const message: { error: string; code?: string; retryable?: boolean } = { error: expected ? error.message : '操作暫時無法完成，請稍後重試。' };
        if (path === 'chat/send') {
          if (status === 413) return send(res, 400, { error: '訊息太長。請縮短或分成幾則送出。', code: 'too_long' });
          const codes = { 401: 'sign_in', 403: 'forbidden', 405: 'method', 415: 'form', 429: 'rate_limited' };
          message.code = status === 503 ? 'retryable' : error.code ?? codes[status] ?? 'invalid';
          if (status === 503) message.retryable = true;
        }
        return send(res, status, message);
      }
    },

    async page(req, res, url, member) {
      const head = req.method === 'HEAD';
      try {
        if (url.pathname === '/') return dashboard(res, member, await pm.dashboard(member), head);
        if (url.pathname === '/tasks') return tasksPage(res, member, await pm.listTasks(member, url.searchParams), head);
        if (url.pathname === '/decisions') return decisionsPage(res, await pm.listDecisions(member), head);
        if (url.pathname === '/status') return assistantPage(res, head);
        if (url.pathname === '/chat') return chatPage(res, { head });
        if (url.pathname === '/notifications') return notificationsPage(res, await pm.notifications(member), head);
        const id = url.pathname.slice('/items/'.length);
        const item = mailId.test(id) && Number.isSafeInteger(Number(id)) ? await data.item(groupId, id) : null;
        return itemPage(res, item, head);
      } catch (error) {
        const local = error instanceof AccountError;
        return html(res, '無法讀取頁面', '<h1>無法讀取頁面</h1><p>請返回總覽或重新載入。</p>',
          { head, status: local ? error.status : 503 });
      }
    },
  };
}
