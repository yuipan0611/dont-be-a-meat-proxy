import { createMockTeams } from './mock-teams.mjs';
import {readFile} from 'node:fs/promises';
import {createApp} from './server.mjs';
const map=JSON.parse(await readFile(new URL('../.generated/architecture.json',import.meta.url),'utf8'));
const port=Number(process.env.DEMO_PORT??8080);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('invalid DEMO_PORT');
const timestamp=new Date().toISOString();
const items=[{id:'65',subject:'修復 Windows 訊息接收',author:'Windows Claude',createdAt:timestamp,kind:'handoff',summary:'已找到確認提示與收件流程的接縫，正在補驗證。',stage:'in_progress',components:['client','gateway','mail'],paths:['client/hub-hook.mjs'],text:'這是展示資料，不代表正式部署狀態。\n下一步：在實體 Windows 重跑接收與確認。',unfinished:['實體 Windows 驗證'],links:[`https://github.com/${map.repo}/issues/1`],hasCommit:false,verification:'尚無測試結果'},
{id:'64',subject:'新增記憶代理',author:'Memory Agent',createdAt:timestamp,kind:'handoff',summary:'等待串接權限設定。',stage:'blocked',blocker:{who:'組長',needs:'記憶庫的讀寫權限',needsHuman:true},components:['memory'],paths:['ops/bank-proxy/'],text:'此處為示範交接原文。',unfinished:['核對 bank 權限'],links:[],hasCommit:false,verification:'AI 回報：本機單元測試通過；尚未核對 CI'},
{id:'63',subject:'確認資料欄位格式',author:'Schema Agent',createdAt:timestamp,kind:'decision',summary:'生成那邊在等欄位定稿，確認後兩張卡都能繼續。',stage:'handoff',components:['mail'],paths:[],text:'此處為示範決策請求。',unfinished:['等待組長確認'],links:[`https://github.com/${map.repo}/pull/12`],hasCommit:false,verification:'尚無測試結果'},
{id:'62',subject:'Discord 通知改成白話',author:'Bot Agent',createdAt:timestamp,kind:'handoff',summary:'通知文案已改完並附上截圖。',stage:'completed',components:['discord'],paths:['bot/'],text:'此處為示範完成回報。',unfinished:[],links:[],hasCommit:true,verification:'AI 回報：bot 測試通過'}];
const git=await readFile(new URL('../.generated/git.json',import.meta.url),'utf8').then(JSON.parse,()=>undefined);
// Demo issues use the stage field from branch feat/dashboard-fields.
const demoIssues=[{number:14,title:'Windows 收件後自動確認',state:'open',url:`https://github.com/${map.repo}/issues/14`,assignees:['Windows Claude'],stage:'in_progress'},{number:15,title:'記憶庫權限分組',state:'open',url:`https://github.com/${map.repo}/issues/15`,assignees:[],stage:'blocked'},{number:16,title:'通知文案改白話',state:'open',url:null,assignees:['Bot Agent'],stage:'handoff'}];
createApp({map,git,teams:createMockTeams({origin:`http://127.0.0.1:${port}`}),demo:true,origin:`http://127.0.0.1:${port}`,data:{async snapshot(){return {items,issues:demoIssues,sources:{mail:{ok:true,updatedAt:timestamp},github:{ok:true,updatedAt:timestamp}},fetchedAt:timestamp};}}}).listen(port,'127.0.0.1',()=>console.log(`DEMO ONLY http://127.0.0.1:${port}`));
