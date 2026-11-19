import { validGroup } from './group-map.mjs';
import { assets,csp } from './assets.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createAuth } from './auth/routes.mjs';

export function createApp({ data, accounts, devices, map, groupId, origin, providerConfig = {}, fetchImpl = fetch, demo = false, now = Date.now }) {
  if(!validGroup(groupId))throw Error('invalid bound group');
  const metadata=entries=>Object.fromEntries(Object.entries(entries??{}).map(([id,{code,...meta}])=>[id,meta]));
  const publicMap={...map,symbols:metadata(map.symbols),sources:metadata(map.sources)};
  const auth = createAuth({ accounts, devices, groupId, origin, providerConfig, fetchImpl, now, demo });
  function send(res, status, value) {
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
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
      const headHome = req.method === 'HEAD' && u.pathname === '/';
      if (!headHome && !['GET','POST'].includes(req.method)) return send(res,405,{error:'不支援此操作'});
      if (u.pathname.startsWith('/auth/') || u.pathname.startsWith('/invite/')) return await auth.handle(req, res, u);
      if (req.method === 'POST') return send(res,405,{error:'此介面唯讀'});
      if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (assets.has(u.pathname)) {
        const [file,type,built]=assets.get(u.pathname);
        res.setHeader('Content-Type',type);
        if (headHome) return res.end();
        const contents = await readFile(new URL(`../${built ? '.generated/ui' : 'public'}/${file}`, import.meta.url));
        return res.end(u.pathname === '/' ? contents.toString()
          .replace('<title>Hub · 架構白板</title>', '<title>nekonode · 專案工作台</title>')
          .replace('<section id="login" class="login" hidden>', '<section id="login" class="login">')
          .replace('<!-- oauth-login -->', auth.loginLinks)
          .replace('<!-- hosted-privacy-link -->', '<a class="small" href="/privacy">隱私權政策</a>') : contents);
      }
      if (u.pathname.startsWith('/api/')) {
        const member = await auth.session(req);
        if (!member || member.group_id !== groupId) return send(res,401,{error:'請先登入；若資格已撤銷請聯絡負責人'});
        if (u.pathname === '/api/me') return send(res,200,{name:member.display_name,demo});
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
