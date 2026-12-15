import { validGroup } from './group-map.ts';
import { assets,csp } from './assets.ts';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createAuth } from './auth/routes.ts';
import { createProjectRoutes, workspacePages } from './pm/routes.ts';
import { chatPage, loginPage, navigation } from './pm/pages.ts';
import { serveDrawio } from './drawio-static.ts';
import { createTeamRoutes } from './teams/routes.ts';
import { boardAsset, boardPage, boardPath } from './git-board-page.ts';
import { PRODUCT_HOME } from './onboarding-login.ts';
import { featureGuidePage, onboardingProviderClass, trialSignInPage } from './onboarding-page.ts';

export interface AppOptions {
  groupId: string;
  origin: string;
  map: any;
  data?: any;
  accounts?: any;
  devices?: any;
  pm?: any;
  providerConfig?: Record<string, any>;
  fetchImpl?: typeof fetch;
  demo?: boolean;
  now?: () => number;
  drawioDir?: string | null;
  gitBoard?: any;
  teams?: any;
  chatInbox?: any;
}

export function createApp({ data, accounts, devices, map, pm, groupId, origin, providerConfig = {}, fetchImpl = fetch, demo = false, now = Date.now, drawioDir = null, gitBoard = null, teams = null, chatInbox = null }: AppOptions) {
  if(!validGroup(groupId))throw Error('invalid bound group');
  const metadata=(entries: Record<string, any>)=>Object.fromEntries(Object.entries(entries??{}).map(([id,{code,...meta}])=>[id,meta]));
  const publicMap={...map,symbols:metadata(map.symbols),sources:metadata(map.sources)};
  const auth = createAuth({ accounts, devices, groupId, origin, providerConfig, fetchImpl, now, demo, pm, teams });
  function send(res, status, value) {
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  }
  const teamRoutes = teams ? createTeamRoutes({ teams, auth, origin, chatInbox }) : null;
  const workspace = pm ? createProjectRoutes({ pm, data, auth, groupId, origin, send }) : null;
  function productHome(res) {
    // 登入後的 / 仍是工作台。公開入口固定轉到白板官網，不轉送 Hub 查詢參數。
    res.writeHead(302, { Location: PRODUCT_HOME });
    return res.end();
  }
  async function whiteboard(res, head = false) {
    const contents = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const page = demo ? contents : contents.replace(
      /<!-- preview-header -->[\s\S]*?<!-- \/preview-header -->/,
      navigation('/architecture', {logout: true, forAgents: true}),
    );
    return res.end(head ? undefined : page);
  }
  return createServer({ requestTimeout: 15_000 }, async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy', csp);
    auth.prune();
    try {
      const u = new URL(req.url, origin);
      if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname === '/privacy') {
        const policy = await readFile(new URL('../public/privacy.html', import.meta.url));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(req.method === 'HEAD' ? undefined : policy);
      }
      const head = req.method === 'HEAD';
      if ((req.method === 'GET' || head) && u.pathname === '/welcome') return productHome(res);
      if ((req.method === 'GET' || head) && u.pathname === '/tour' && teamRoutes) return featureGuidePage(res, head);
      // 自架 draw.io：只給已登入的成員（demo 模式除外），避免本站被當成公開的 draw.io 主機。
      if (u.pathname === '/drawio' || u.pathname.startsWith('/drawio/')) {
        if (!demo) {
          const member = await auth.session(req);
          if (!member || member.group_id !== groupId) return send(res,401,{error:'請先登入；若資格已撤銷請聯絡負責人'});
        }
        return await serveDrawio(req, res, u.pathname, drawioDir);
      }
      if (!['GET', 'POST', 'HEAD'].includes(req.method)) return send(res,405,{error:'不支援此操作'});
      if (u.pathname === '/try') {
        if (req.method === 'POST') {
          return teamRoutes ? await teamRoutes.saveTrial(req, res, send)
            : send(res, 503, { error: 'Team boards are temporarily unavailable.' });
        }
        const save = u.searchParams.get('save') === '1';
        if (save && !teamRoutes) return send(res, 503, { error: 'Team boards are temporarily unavailable.' });
        if (save && !await teams.session(auth.teamToken(req))) {
          return trialSignInPage(res, {
            controls: auth.teamLoginLinks(undefined, undefined, '/try?save=1', 'en'), head,
            cancelled: u.searchParams.has('cancelled'), failed: u.searchParams.has('error'),
          });
        }
        return boardPage(res, head, { trial: true, saveTrial: save });
      }
      if (u.pathname.startsWith('/api/teams/')) {
        if (!teamRoutes) return send(res, 503, { error: '團隊服務尚未啟用。' });
        return await teamRoutes.board(req, res, u, send);
      }
      if (u.pathname === '/teams' || u.pathname.startsWith('/teams/') || u.pathname.startsWith('/j/')) {
        if (!teamRoutes) return send(res, 503, { error: '團隊服務尚未啟用。' });
        return await teamRoutes.page(req, res, u);
      }
      if (u.pathname.startsWith('/api/git-boards/')) {
        if (!gitBoard) return send(res,503,{error:'白板服務尚未啟用'});
        const member = await auth.session(req);
        if (member && member.group_id !== groupId) return send(res,403,{error:'無法存取此白板'});
        return await gitBoard(req, res, u, member);
      }
      if (u.pathname.startsWith('/auth/') || u.pathname.startsWith('/invite/')) {
        return head ? send(res,405,{error:'不支援此操作'}) : await auth.handle(req, res, u);
      }
      if (u.pathname.startsWith('/api/pm/') && workspace && !head) return await workspace.api(req, res, u);
      if (req.method === 'POST') return send(res,405,{error:'此介面唯讀'});
      // demo 模式沒有工作台後端：聊天頁改用瀏覽器內的假資料展示。
      if (demo && u.pathname === '/chat') return chatPage(res, { head, demo: true });
      if (u.pathname === '/login') return loginPage(res, auth.loginLinks(u.searchParams.get('returnTo'), onboardingProviderClass), {
        cancelled: u.searchParams.get('login') === 'cancelled', head, showGuide: Boolean(teamRoutes),
      });
      if (boardPath(u.pathname)) {
        const member = await auth.session(req);
        if (!member || member.group_id !== groupId) {
          res.writeHead(302, { Location: '/login?returnTo=' + encodeURIComponent(u.pathname) });
          return res.end();
        }
        return boardPage(res, head);
      }
      if (u.pathname.startsWith('/git-board-assets/') && await boardAsset(res, u.pathname, head)) return;
      if (workspacePages.has(u.pathname) || u.pathname.startsWith('/items/')) {
        const member = await auth.session(req);
        if (!member) {
          if (u.pathname === '/') return productHome(res);
          res.writeHead(302, { Location: '/login' });
          return res.end();
        }
        if (u.pathname === '/architecture' || (demo && u.pathname === '/')) return await whiteboard(res, head);
        if (workspace) return await workspace.page(req, res, u, member);
      }
      if (assets.has(u.pathname)) {
        const [file,type,built]=assets.get(u.pathname);
        res.setHeader('Content-Type',type);
        if (head) return res.end();
        const contents = await readFile(new URL(`../${built ? '.generated/ui' : 'public'}/${file}`, import.meta.url));
        return res.end(contents);
      }
      if (head) return send(res,405,{error:'不支援此操作'});
      if (u.pathname.startsWith('/api/')) {
        const member = await auth.session(req);
        if (!member || member.group_id !== groupId) return send(res,401,{error:'請先登入；若資格已撤銷請聯絡負責人'});
        if (u.pathname === '/api/me') {
          const draftOwner = demo ? 'demo' : createHash('sha256')
            .update(JSON.stringify([groupId,member.member_id])).digest('hex');
          return send(res,200,{name:member.display_name,demo,draftOwner});
        }
        if (u.pathname === '/api/architecture') return send(res,200,publicMap);
        const codeMatch=u.pathname.match(/^\/api\/code\/(.+)$/);
        if(codeMatch){let id;try{id=decodeURIComponent(codeMatch[1]);}catch{return send(res,400,{error:'無效的函式識別'});}
          const code=Object.hasOwn(map.symbols??{},id)?map.symbols[id]:Object.hasOwn(map.sources??{},id)?map.sources[id]:null;return send(res,code?200:404,code?{...code,snapshot:map.codeSnapshot}:{error:'函式不在本組快照白名單中'});}
        const snapshot=await data.snapshot(member.group_id);
        if (u.pathname === '/api/overview') return send(res,200,snapshot);
        const match=u.pathname.match(/^\/api\/items\/(\d+)$/);
        if (match) { const item=snapshot.items.find(i=>i.id===match[1]); return send(res,item?200:404,item??{error:'紀錄不在最近查詢範圍內'}); }
      }
      return send(res,404,{error:'找不到此頁面'});
    } catch { send(res,503,{error:'資料暫時無法取得，請稍後重試'}); }
  });
}
