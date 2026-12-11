import { readFile } from 'node:fs/promises';
import { escapeHtml } from './auth/pages.ts';
import { csp } from './assets.mjs';

// Only a canonical board deep link can be carried through the OAuth round trip.
export function boardPath(path) {
  return typeof path === 'string' && /^\/git-boards\/[a-zA-Z0-9_-]{1,64}$/.test(path) ? path : '';
}

export function boardPage(res, head, { team, viewScope, canvasPreview, chatInbox = false }: { team?: any; viewScope?: string; canvasPreview?: boolean; chatInbox?: boolean } = {}) {
  res.setHeader('Content-Security-Policy', csp.replace("img-src 'self'", "img-src 'self' data:").replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  if (team && canvasPreview) {
    return res.end(head ? undefined : `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(team.name)} · Pawprint</title><link rel="icon" href="/brand/nekonode-app-icon.svg">
<link rel="stylesheet" href="/pawprint-team-board.css"><script type="module" src="/pawprint-team-board.js"></script></head>
<body><div id="pawprint-team-board" data-team="${escapeHtml(team.id)}" data-name="${escapeHtml(team.name)}" data-role="${team.role === 'owner' ? 'owner' : 'member'}"${chatInbox ? ' data-inbox="1"' : ''}></div></body></html>`);
  }
  res.end(head ? undefined : `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${team ? escapeHtml(team.name) + " · Pawprint" : "Git 白板 · open-heptabase"}</title><link rel="icon" href="/brand/nekonode-app-icon.svg">
<link rel="stylesheet" href="/git-board-host.css"><link rel="stylesheet" href="/git-board-assets/board.css">
<script type="module" src="/git-board-host.js"></script></head>
<body class="git-board-page${team ? " git-board-team" : ""}">
${team ? `<header class="team-board-header"><a href="/teams">我的小組</a><div>${escapeHtml(team.name)}</div>${chatInbox ? `<a href="/teams/${team.id}/inbox">聊天收件匣</a>` : ""}<a href="/teams/${team.id}/board?layout=canvas">試用新版畫布</a><a href="/teams/${team.id}">成員與邀請</a></header>` : ""}
<main id="git-board-root" aria-label="Git 白板"${team ? ` data-team="${team.id}" data-view-scope="${viewScope}" data-role="${team.role}"` : ""}></main></body></html>`);
}

// 聊天收件匣頁：外框由伺服器給，內容由 pawprint-chat-inbox.js（React）畫。
export function chatInboxPage(res, head, { team }) {
  res.setHeader('Content-Security-Policy', csp);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(head ? undefined : `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>聊天收件匣 · ${escapeHtml(team.name)} · Pawprint</title><link rel="icon" href="/brand/nekonode-app-icon.svg">
<link rel="stylesheet" href="/pawprint-chat-inbox.css"><script type="module" src="/pawprint-chat-inbox.js"></script></head>
<body><div id="pawprint-chat-inbox" data-team="${escapeHtml(team.id)}" data-name="${escapeHtml(team.name)}"></div></body></html>`);
}

const contentTypes = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
export async function boardAsset(res, path, head) {
  const match = /^\/git-board-assets\/([a-zA-Z0-9_-]+\.(js|css|svg))$/.exec(path);
  if (!match) return false;
  try {
    const bytes = await readFile(new URL('../git-board/public/' + match[1], import.meta.url));
    res.writeHead(200, { 'Content-Type': contentTypes[match[2]] + '; charset=utf-8' });
    res.end(head ? undefined : bytes);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
