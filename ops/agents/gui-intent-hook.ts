#!/usr/bin/env node
// UserPromptSubmit hook：偵測「需要電腦操作」的請求，提醒 Claude 改派 Codex（ops/agents/delegate-gui.sh）。
// 只注入提醒文字，不阻擋、不執行任何動作。
let raw = '';
process.stdin.on('data', (d: Buffer) => { raw += d; }).on('end', () => {
  let prompt = '';
  try { prompt = String(JSON.parse(raw).prompt ?? ''); } catch { return; }
  const words = /computer[ -]?use|rustdesk|遠端桌面|點擊|點一下|按鈕|截圖|螢幕|畫面上|視窗|桌面\s*app|desktop app|finder|系統設定|captcha|你是人類|discord\s*(app|應用程式)|開.{0,4}(app|應用程式)|操作.{0,6}(電腦|瀏覽器|網頁|windows|mac)|幫我(點|按|登入|填)/i;
  if (!words.test(prompt)) return;
  const additionalContext = [
    '［GUI 任務提醒］這個請求看起來需要電腦操作（點畫面、桌面 App、RustDesk 或需登入的網頁）。',
    '本 session 是 Orca 的終端機版 Claude Code，沒有 Computer use；請改派 Codex：',
    '  sh ops/agents/delegate-gui.sh "<具體步驟與完成條件>"',
    '寫任務時：步驟具體、標出 YUI 必須親手做的（登入、密碼、token、CAPTCHA），不要讓 Codex 碰任何秘密。',
    '若只需讀網頁或打 API，優先用 Bash/curl/gh 等 CLI；能 CLI 完成就不要派 GUI。',
  ].join('\n');
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } }));
});
