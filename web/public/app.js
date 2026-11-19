import {createExplorer} from './explorer.js';
const $=s=>document.querySelector(s);
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
const standalone=$('meta[name=hub-map-mode]').content==='static';
const stages={in_progress:'正在處理',blocked:'遇到阻塞',handoff:'已交接',completed:'AI 回報完成',unreported:'尚未標註工作階段'};
let explorer,map,snapshot,selectedItem=null,busy=false;
const time=s=>s?new Date(s).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'尚無成功紀錄';
function empty(text){return node('p',text,'empty');}
function button(text,fn,cls='secondary'){const b=node('button',text,cls);b.addEventListener('click',fn);return b;}
function link(url,label){const a=node('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;}
function pathLink(p){if(!map.repo)return node('span',p,'path');const a=link(`https://github.com/${map.repo}/${p.endsWith('/')?'tree':'blob'}/${encodeURIComponent(map.ref??'master')}/${p.split('/').map(encodeURIComponent).join('/')}`,p);a.className='path';return a;}
async function api(path){const r=await fetch(path);if(r.status===401){explorer?.destroy();$('#workspace').hidden=true;$('#login').hidden=false;throw new Error('請重新登入');}if(!r.ok)throw new Error('目前無法讀取資料，請稍後重試。');return r.json();}
function showTab(name){for(const id of ['overview','architecture','activity'])$('#'+id).hidden=id!==name;document.querySelectorAll('[data-tab]').forEach(b=>{if(b.dataset.tab===name)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});}
function itemCard(i){const b=button('',()=>selectItem(i),'card'+(selectedItem?.id===i.id?' selected':''));b.dataset.itemId=i.id;b.append(node('span',stages[i.stage],`tag ${i.stage}`),node('h3',i.subject),node('p',i.summary),node('div',`${i.author} · ${time(i.createdAt)} · Mail #${i.id}`,'meta'));b.append(node('div',i.components.length?i.components.map(id=>map.nodes.find(n=>n.id===id)?.name??id).join(' / '):'尚未標註影響範圍','meta'));return b;}
function selectItem(i){selectedItem=i;showTab('activity');renderActivity();}
function renderOverview(){const el=$('#overview');el.replaceChildren();const stats=node('div',undefined,'stats');for(const[label,count]of[['近期工作回報',snapshot.items.length],['回報遇到阻塞',snapshot.items.filter(i=>i.stage==='blocked').length],['近期開啟任務',snapshot.issues.filter(i=>i.state==='open').length]]){const s=node('div',label,'stat');s.append(node('strong',String(count)));stats.append(s);}el.append(stats);const cols=node('div',undefined,'columns'),recent=node('div'),issues=node('div');recent.append(node('h2','接續最近的工作'));snapshot.items.slice(0,4).forEach(i=>recent.append(itemCard(i)));if(!snapshot.items.length)recent.append(empty('還沒有工作紀錄。AI 留下交接後，這裡就會出現。'));issues.append(node('h2','正式任務與下一步'));for(const i of snapshot.issues.filter(i=>i.state==='open').slice(0,6)){const c=node('div',undefined,'card');if(i.url)c.append(link(i.url,`#${i.number} ${i.title}`));else c.append(node('p',i.title));c.append(node('div',i.assignees.length?`負責：${i.assignees.join('、')}`:'尚未指派','meta'));issues.append(c);}if(!snapshot.issues.length)issues.append(empty('尚無任務資料。請留意上方來源狀態。'));issues.append(node('p','任務關閉、程式提交與測試通過，是三件不同的事。','muted small'));cols.append(recent,issues);el.append(cols);}
function renderActivity(){const list=$('#activity-list'),detail=$('#item-detail');list.replaceChildren();const filter=$('#filter').value,items=snapshot.items.filter(i=>filter==='all'||i.stage===filter);items.forEach(i=>list.append(itemCard(i)));if(!items.length)list.append(empty('這個條件下沒有工作回報。'));detail.replaceChildren();if(!selectedItem){detail.append(node('h2','從一則交接開始'),node('p','選取工作回報，就能看到原文、影響範圍與結果依據。','muted'));return;}const i=selectedItem;if(i.createdAt&&Date.now()-Date.parse(i.createdAt)>86400000)detail.append(node('p','這則回報已超過 24 小時，請核對最新交接。','notice'));detail.append(node('span',`Mail #${i.id}`,'tag'),node('h2',i.subject),node('p',`${i.author} · ${time(i.createdAt)}`,'meta'),node('p',stages[i.stage]));detail.append(button('在架構上查看影響範圍',()=>{showTab('architecture');explorer.update(snapshot,i);explorer.showWork(i);}));detail.append(node('h3','相關程式'));if(!i.paths.length)detail.append(node('p','尚未提供檔案路徑。','muted'));i.paths.forEach(p=>detail.append(pathLink(p)));detail.append(node('h3','結果與依據'),node('p',i.hasCommit?'已有 commit／PR 連結；測試結果仍需另外核對。':'尚無 commit／PR 連結。'),node('p',i.verification));i.links.forEach(l=>{const p=node('p');p.append(link(l,l.replace('https://github.com/','')));detail.append(p);});detail.append(node('h3','交接原文'),node('div',i.text,'record-text'));if(i.unfinished.length){detail.append(node('h3','待接續'));const ul=node('ul');i.unfinished.forEach(t=>ul.append(node('li',String(t))));detail.append(ul);}}
async function refresh(){if(busy)return;busy=true;$('#refresh').disabled=true;try{snapshot=await api('/api/overview');if(selectedItem)selectedItem=snapshot.items.find(i=>i.id===selectedItem.id)??selectedItem;$('#status').replaceChildren();for(const[source,s]of Object.entries(snapshot.sources))if(!s.ok)$('#status').append(node('p',`${s.message}；最後成功：${time(s.updatedAt)}。目前保留先前資料。`,'error'));$('#updated').textContent=`工作資料取得：${time(snapshot.fetchedAt)}（台北時間）`;renderOverview();renderActivity();explorer.update(snapshot,selectedItem);}catch(e){$('#status').replaceChildren(node('p',e.message,'error'));}finally{busy=false;$('#refresh').disabled=false;}}
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.tab)));$('#filter').addEventListener('change',renderActivity);$('#refresh').addEventListener('click',refresh);
if(new URLSearchParams(location.search).get('login')==='cancelled')$('#login').append(node('p','你已取消登入，準備好後可以再試一次。','notice'));
try{
 const me=standalone?null:await api('/api/me');
 map=standalone?await api('./map.json'):await api('/api/architecture');
 const sourceApi=standalone?async path=>{
  const id=decodeURIComponent(path.slice('/api/code/'.length));
  const source=Object.hasOwn(map.symbols,id)?map.symbols[id]:Object.hasOwn(map.sources??{},id)?map.sources[id]:null;
  if(!source)throw Error('找不到原始碼');
  return source;
 }:api;
 explorer=createExplorer({map,api:sourceApi,onItem:selectItem,onClear:()=>{selectedItem=null;}});
 showTab('architecture');
 $('#login').hidden=true;
 $('#workspace').hidden=false;
 $('#project-name').textContent=map.heading??map.project;
 $('#project-description').textContent=map.description;
 document.title=`${map.project} · 架構白板`;
 if(standalone){
  $('.main-tabs').hidden=true;
  $('#refresh').hidden=true;
  $('#work-sources').hidden=true;
 }else{
  $('#demo').hidden=!me.demo;
  $('#account').append(node('span',me.name));
  if(!me.demo){
   const settings=node('a','帳號設定','secondary');
   settings.href='/auth/settings';
   const devices=node('a','裝置 token','secondary');
   devices.href='/auth/devices';
   $('#account').append(settings,devices,button('登出',async()=>{await fetch('/auth/logout',{method:'POST'});location.reload();}));
  }
  await refresh();
  setInterval(()=>{if(!document.hidden&&!document.activeElement?.closest('.card,.workbench'))refresh();},30000);
 }
}catch(error){
 if(error.message!=='請重新登入'){
  $('#fatal').hidden=false;
  $('#fatal').textContent=error.message;
 }
}
