import { validGroup } from './group-map.mjs';
import { assets,csp } from './assets.mjs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createAuth } from './auth/routes.mjs';
import { createProjectRoutes, workspacePages } from './pm/routes.mjs';
import { chatPage, loginPage, navigation } from './pm/pages.mjs';
import { serveDrawio } from './drawio-static.mjs';

export function createApp({ data, accounts, devices, map, pm, groupId, origin, providerConfig = {}, fetchImpl = fetch, demo = false, now = Date.now, drawioDir = null }) {
  if(!validGroup(groupId))throw Error('invalid bound group');
  const metadata=entries=>Object.fromEntries(Object.entries(entries??{}).map(([id,{code,...meta}])=>[id,meta]));
  const publicMap={...map,symbols:metadata(map.symbols),sources:metadata(map.sources)};
  const auth = createAuth({ accounts, devices, groupId, origin, providerConfig, fetchImpl, now, demo, pm });
  function send(res, status, value) {
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  }
  const workspace = pm ? createProjectRoutes({ pm, data, auth, groupId, origin, send }) : null;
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
      // 自架 draw.io：只給已登入的成員（demo 模式除外），避免本站被當成公開的 draw.io 主機。
      if (u.pathname === '/drawio' || u.pathname.startsWith('/drawio/')) {
        if (!demo) {
          const member = await auth.session(req);
          if (!member || member.group_id !== groupId) return send(res,401,{error:'請先登入；若資格已撤銷請聯絡負責人'});
        }
        return await serveDrawio(req, res, u.pathname, drawioDir);
      }
      if (!['GET', 'POST', 'HEAD'].includes(req.method)) return send(res,405,{error:'不支援此操作'});
      if (u.pathname.startsWith('/auth/') || u.pathname.startsWith('/invite/')) {
        return head ? send(res,405,{error:'不支援此操作'}) : await auth.handle(req, res, u);
      }
      if (u.pathname.startsWith('/api/pm/') && workspace && !head) return await workspace.api(req, res, u);
      if (req.method === 'POST') return send(res,405,{error:'此介面唯讀'});
      // demo 模式沒有工作台後端：聊天頁改用瀏覽器內的假資料展示。
      if (demo && u.pathname === '/chat') return chatPage(res, { head, demo: true });
      if (u.pathname === '/login') return loginPage(res, auth.loginLinks, { cancelled: u.searchParams.get('login') === 'cancelled', head });
      if (workspacePages.has(u.pathname) || u.pathname.startsWith('/items/')) {
        const member = await auth.session(req);
        if (!member) {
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
