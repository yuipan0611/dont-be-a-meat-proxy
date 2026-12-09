import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import { IdentityTakenError } from './accounts.mjs';
import { RepoUnavailableError } from './github-git.mjs';
const hash = s => createHash('sha256').update(s).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const assets = { '/': ['index.html','text/html; charset=utf-8'], '/app.js': ['../.generated/ui/app.js','text/javascript; charset=utf-8'], '/app.css': ['../.generated/ui/app.css','text/css; charset=utf-8'], '/fonts/inter-latin.woff2': ['fonts/inter-latin.woff2','font/woff2'], '/font-licenses.txt': ['fonts/LICENSES.txt','text/plain; charset=utf-8'], '/ui-licenses.txt': ['../.generated/ui/THIRD_PARTY_LICENSES.txt','text/plain; charset=utf-8'] };
// `git` is a build-time snapshot used only when no live GitHub source is configured (local preview), marked X-Hub-Mock.
const noGit = { commits:[], refs:[], tags:[], nextOffset:null, total:0, remote:null };
const teamPath = /^\/api\/(?:teams|invites)(?:\/|$)/;
const gitBoardPath = /^\/api(?:\/teams\/(team-[a-z0-9]{6,12}))?\/git-boards\/[\w.-]{1,80}\/git$/;
const DEMO_ACCOUNT = { id:'00000000-0000-4000-8000-000000000000', name:'示範使用者', isAdmin:false, providers:[] };
// Mail data for someone outside the Mail group: an empty board that says why, instead of an error page.
const noMail = (fetchedAt) => ({ items:[], issues:[], decisions:[], sources:{ mail:{ ok:false, message:'你的小組還沒接上 Agent Mail，工作回報會在接上後出現。' }, github:{ ok:true } }, fetchedAt });
/**
 * accounts: createPgAccounts / createMemoryAccounts. teams: createTeamsApi handler (null = 501).
 * teamStore: the store behind `teams` (for team git boards). gitSource: createGitHubGit (null = build snapshot).
 * Discord sign-in uses clientId/clientSecret; google = { clientId, clientSecret } turns on Google sign-in.
 */
export function createApp({ data, map, git = noGit, gitSource = null, accounts, teams = null, teamStore = null, origin, clientId, clientSecret, google = null, fetchImpl = fetch, demo = false, now = () => Date.now() }) {
  const sessions = new Map(), flows = new Map();
  const providers = { discord: { authorize:'https://discord.com/oauth2/authorize', token:'https://discord.com/api/oauth2/token', scope:'identify', clientId, clientSecret, redirect:`${origin}/auth/callback` } };
  if (google) providers.google = { authorize:'https://accounts.google.com/o/oauth2/v2/auth', token:'https://oauth2.googleapis.com/token', scope:'openid email profile', clientId:google.clientId, clientSecret:google.clientSecret, redirect:`${origin}/auth/google/callback` };
  async function profileOf(provider, accessToken) {
    const headers = { Authorization:`Bearer ${accessToken}` }, signal = AbortSignal.timeout(8000);
    if (provider === 'google') {
      const r = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo',{headers,signal}); if (!r.ok) return null;
      const u = await r.json(); if (typeof u.sub !== 'string') return null;
      return { provider, subject:u.sub, name:u.name ?? u.email, email:typeof u.email==='string'?u.email:null, emailVerified:u.email_verified===true, avatar:u.picture };
    }
    const r = await fetchImpl('https://discord.com/api/v10/users/@me',{headers,signal}); if (!r.ok) return null;
    const u = await r.json(); if (!/^[0-9]{17,20}$/.test(String(u.id))) return null;
    return { provider, subject:String(u.id), name:u.global_name ?? u.username, email:null, emailVerified:false, avatar:null };
  }
  async function legacyMember(account) {
    if (demo) return { id:'demo', display_name:account.name, group_id:'group-a' };
    const discordId = await accounts.subjectOf(account.id, 'discord');
    return discordId ? data.member(discordId) : null;
  }
  const cookies = req => Object.fromEntries((req.headers.cookie ?? '').split(';').map(s => s.trim().split('=')));
  const cookie = (name, value, age) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${demo ? '' : '; Secure'}`;
  const redirectUri = `${origin}/auth/callback`;
  function send(res, status, value) { if(res.authPage && status>=400){res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});res.end(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>暫時無法登入 · Hub</title><link rel="stylesheet" href="/app.css"><div class="login"><main class="login-main"><div class="login-center"><div class="login-form"><h1>暫時無法登入</h1><p class="lead">${value.error}</p><a class="btn btn-primary btn-lg" href="/auth/login">重新登入</a></div></div></main></div></html>`);return;} res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); }
  function redirect(res, url, setCookie) { res.writeHead(302, { Location: url, ...(setCookie ? { 'Set-Cookie':setCookie } : {}) }); res.end(); }
  function clean() { for (const cache of [sessions, flows]) for (const [k,v] of cache) if(v.expires <= now()) cache.delete(k); }
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    // TENTATIVE: blob: lets version frames show design images kept in the browser (ui/board/images.ts).
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    clean();
    try {
      const u = new URL(req.url, origin), c = cookies(req);
      if (!['GET','POST'].includes(req.method)) return send(res,405,{error:'不支援此操作'});
      let body = null;
      // MOCK: only the demo passes `teams`; without it the team API answers 501 below and POST stays logout-only.
      if (req.method === 'POST' && teams && teamPath.test(u.pathname)) {
        if (req.headers.origin !== origin) return send(res,403,{error:'來源不符'});
        let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 4096) return send(res,413,{error:'內容太長'}); }
        try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res,400,{error:'格式錯誤'}); }
      } else if (req.method === 'POST') {
        if (u.pathname !== '/auth/logout') return send(res,405,{error:'此介面唯讀'});
        if (req.headers.origin !== origin) return send(res,403,{error:'來源無效'});
        sessions.delete(hash(c.hub_session ?? ''));
        res.setHeader('Set-Cookie',cookie('hub_session','',0));
        return send(res,200,{ok:true});
      }
      const start = u.pathname.match(/^\/auth(?:\/(google|discord))?\/login$/);
      if (start) {
        if (demo) return redirect(res,'/');
        const provider = start[1] ?? (providers.google ? 'google' : 'discord'), p = providers[provider];
        if (!p) return redirect(res,'/auth/discord/login');
        if (flows.size >= 500) return send(res,429,{error:'請稍後再試'});
        // ?link=1 while signed in: add this provider to the same person instead of signing in as someone new.
        const linkTo = u.searchParams.get('link') === '1' ? sessions.get(hash(c.hub_session ?? ''))?.accountId ?? null : null;
        const state = random(); flows.set(hash(state),{provider,linkTo,expires:now()+300_000});
        const url = new URL(p.authorize);
        url.search = new URLSearchParams({client_id:p.clientId,redirect_uri:p.redirect,response_type:'code',scope:p.scope,state,...(provider==='google'?{prompt:'select_account'}:{})});
        return redirect(res,url.href,cookie('hub_oauth',state,300));
      }
      const back = u.pathname === '/auth/callback' ? 'discord' : u.pathname === '/auth/google/callback' ? 'google' : null;
      if (back) {
        res.authPage = true;
        const state=u.searchParams.get('state'), flow=state && flows.get(hash(state)), p=providers[back];
        if (u.searchParams.has('error')) return redirect(res,'/?login=cancelled',cookie('hub_oauth','',0));
        const issuer = back === 'google' ? 'https://accounts.google.com' : 'https://discord.com';
        if (!p || !flow || flow.provider !== back || c.hub_oauth !== state || !u.searchParams.get('code') || (u.searchParams.has('iss') && u.searchParams.get('iss') !== issuer)) return send(res,400,{error:'登入已失效，請重新登入'});
        flows.delete(hash(state));
        const label = back === 'google' ? 'Google' : 'Discord';
        const tokenRes = await fetchImpl(p.token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:p.clientId,client_secret:p.clientSecret,grant_type:'authorization_code',code:u.searchParams.get('code'),redirect_uri:p.redirect}),signal:AbortSignal.timeout(8000)});
        if (!tokenRes.ok) return send(res,502,{error:`${label} 登入暫時失敗`});
        const token=await tokenRes.json();
        const profile = typeof token.access_token === 'string' ? await profileOf(back, token.access_token) : null;
        if (!profile) return send(res,502,{error:`${label} 身分無法確認`});
        let account;
        try { account = await accounts.signIn(profile, flow.linkTo); }
        catch (e) { if (e instanceof IdentityTakenError) return send(res,409,{error:`這個 ${label} 帳號已經連到另一位成員。請先用那個帳號登入，或請 Yui 協助合併。`}); throw e; }
        if (sessions.size >= 500) return send(res,429,{error:'請稍後再試'});
        const sid=random(); sessions.set(hash(sid),{accountId:account.id,expires:now()+4*3600_000});
        return redirect(res,flow.linkTo?'/teams?linked='+back:'/',[cookie('hub_session',sid,4*3600),cookie('hub_oauth','',0)]);
      }
      if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (/^\/(teams|join)(\/|$)/.test(u.pathname) && req.method === 'GET') { res.setHeader('Content-Type','text/html; charset=utf-8'); return res.end(await readFile(new URL('../public/index.html',import.meta.url))); }
      if (assets[u.pathname]) {
        const [file,type]=assets[u.pathname];
        res.setHeader('Content-Type',type);
        return res.end(await readFile(new URL(`../public/${file}`,import.meta.url)));
      }
      if (u.pathname.startsWith('/api/')) {
        const s=sessions.get(hash(c.hub_session ?? ''));
        const account=demo ? DEMO_ACCOUNT : s && await accounts.account(s.accountId);
        if (!account) return send(res,401,{error:'請先登入'});
        if (u.pathname === '/api/me') return send(res,200,{id:account.id,name:account.name,demo,admin:account.isAdmin,providers:account.providers,loginProviders:Object.keys(providers)});
        const g = u.pathname.match(gitBoardPath);
        if (g) {
          const offset=Math.max(0,Number.parseInt(u.searchParams.get('offset')??'0',10)||0);
          let repo = map.repo;
          // The Hub project's own board (no team) stays limited to Mail members and admins, like before sign-in opened up.
          if (!g[1] && !account.isAdmin && !(await legacyMember(account))) return send(res,403,{error:'這張白板只給專案成員看。請到「你的小組」打開自己小組的白板。'});
          if (g[1]) {
            const team = teamStore && await teamStore.team(g[1]);
            if (!team || (!account.isAdmin && !(await teamStore.role(team.id, account.id)))) return send(res,404,{error:'找不到這個小組，或你還不是組員'});
            if (!team.repo) return send(res,409,{error:'這個小組還沒連上 GitHub 專案，請組長在小組頁貼上專案網址。'});
            repo = team.repo;
          }
          if (gitSource) {
            try {
              const { private: hidden, ...page } = await gitSource.page(repo, offset);
              // A private repo shows only on teams an admin linked it to (Hub's token can read other teams' repos).
              if (hidden && g[1] && !(await teamStore.team(g[1])).repoPrivateOk) return send(res,403,{error:'這個小組連的是私人專案，要請 Yui 幫忙開通才看得到。'});
              return send(res,200,page);
            }
            catch (e) { if (e instanceof RepoUnavailableError) return send(res,502,{error:e.status===404?'讀不到這個 GitHub 專案，可能是私人專案或已改名。':'GitHub 暫時讀不到，請稍後再試。'}); throw e; }
          }
          const size=100, commits=git.commits.slice(offset,offset+size); res.setHeader('X-Hub-Mock','build-snapshot');
          return send(res,200,{...git,commits,nextOffset:offset+size<git.commits.length?offset+size:null,total:git.commits.length});
        }
        if (teamPath.test(u.pathname)) {
          if (!teams) return send(res,501,{error:'建組與邀請還沒接上後端'});
          const [status, value] = await teams(req.method, u.pathname, req.method === 'GET' ? {all:u.searchParams.get('all')==='1'} : body, account);
          return send(res,status,value);
        }
        // Architecture map and source of the Hub project: members of the configured Mail group and admins only.
        const projectOnly = u.pathname === '/api/architecture' || u.pathname.startsWith('/api/code/');
        if (projectOnly && !account.isAdmin && !(await legacyMember(account))) return send(res,403,{error:'系統架構只給專案成員看。'});
        if (u.pathname === '/api/architecture') return send(res,200,{...map,symbols:Object.fromEntries(Object.entries(map.symbols??{}).map(([id,{code,...meta}])=>[id,meta]))});
        const codeMatch=u.pathname.match(/^\/api\/code\/(.+)$/);
        if(codeMatch){let id;try{id=decodeURIComponent(codeMatch[1]);}catch{return send(res,400,{error:'無效的函式識別'});}
          const code=Object.hasOwn(map.symbols??{},id)?map.symbols[id]:null;return send(res,code?200:404,code?{...code,snapshot:map.codeSnapshot}:{error:'函式不在本組快照白名單中'});}
        // Agent Mail work reports stay limited to active members of the configured Mail group (Discord-linked).
        const member = await legacyMember(account);
        const snapshot = member ? await data.snapshot(member.group_id) : noMail(new Date(now()).toISOString());
        if (u.pathname === '/api/overview') return send(res,200,snapshot);
        const match=u.pathname.match(/^\/api\/items\/(\d+)$/);
        if (match) { const item=snapshot.items.find(i=>i.id===match[1]); return send(res,item?200:404,item??{error:'紀錄不在最近查詢範圍內'}); }
      }
      return send(res,404,{error:'找不到此頁面'});
    } catch { send(res,503,{error:'資料暫時無法取得，請稍後重試'}); }
  });
}
