import {mountBoard,openDesignDraft} from './board.js';
import {createPageIndex,pageAncestors,searchPages,cardPageId,pageHash} from './pages.ts';
import {createArchitectureActions} from './webmcp.ts';
// C4 context/container/component/code + a project-specific protocol level.
// Relationships are source-backed design facts, never live traffic telemetry.
const $ = (s: string): any => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const el = (tag: string, text?: any, cls?: string): any => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
const svg = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const [k,v] of Object.entries(attrs)) n.setAttribute(k,v); return n; };
const button = (text, fn, cls = 'secondary') => { const b = el('button', text, cls); b.type = 'button'; b.addEventListener('click', fn); return b; };
const icons = {
 person: '<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3M8 21v-3m8 3v-3"/>',
 computer: '<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M8 21h8m-4-5v5"/>',
 server: '<rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="14" width="16" height="7" rx="2"/><path d="M8 6.5h.01M8 17.5h.01M12 6.5h5m-5 11h5"/>',
 message: '<path d="M21 11a8 8 0 0 1-8 8H6l-4 3V10a8 8 0 0 1 8-8h3a8 8 0 0 1 8 9Z"/><path d="M7 8h9M7 12h6"/>',
 code: '<path d="m8 5-7 7 7 7m8-14 7 7-7 7m-3-17-2 20"/>',
 lock: '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v3"/>',
 data: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0"/>',
 sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path class="sidebar-chevron" d="m16 9-3 3 3 3"/>',
 draft: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v9h9"/>',
 folder: '<path d="M2 6V3h7l3 3h10v15H2Z"/>',
 play: '<path d="m8 4 12 8-12 8Z"/>',
 pause: '<path d="M8 4v16M16 4v16"/>',
 arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
 details: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M14 5v14m3-9h1m-1 3h1"/>',
 search: '<circle cx="10" cy="10" r="7"/><path d="m15 15 7 7"/>',
};
function icon(name) { const n = svg('svg', { viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', 'stroke-width':1.5, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true' }); n.innerHTML = icons[name] ?? icons.server; return n; }
export function createExplorer({map,api,draftOwner,onItem,onClear=()=>{},onOpenArchitecture=()=>{}}){
 const atlas=map.atlas,presentation=map.board??{},flows=map.flows??[];
 const contextNodes=presentation.contextNodes??[],servicePage=presentation.servicePage;
 if(!atlas?.services?.length)throw Error('架構模型尚未建置，請先執行 npm run build。');
 const pages=createPageIndex(map),services=new Map<string, any>(atlas.services.map(s=>[s.id,s]));
 const modules=new Map<string, any>(atlas.modules.map(m=>[m.id,m]));
 const panel=$('#architecture');panel.replaceChildren();panel.className='workbench board-workbench';
 document.body.classList.add('board-shell');
 const mobile=matchMedia('(max-width: 760px)'),reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let current='home',selected=null,linkedPageId=null,hoveredPageId=null,transitionAnimation=null,workFocus=null,snapshot={items:[]},request=0,playing=false,step=-1,timer=null,activeFlow=flows[0],sidebarOpen=!mobile.matches;
 const expanded=new Set(['home',servicePage?.id].filter(Boolean));
 const sidebar=el('aside',undefined,'page-sidebar');sidebar.id='architecture-sidebar';sidebar.setAttribute('aria-label','架構頁面目錄');
 const sideHead=el('div',undefined,'sidebar-head');sideHead.append(icon('folder'),el('strong',presentation.sidebar??'架構目錄'));
 const searchWrap=el('label',undefined,'tree-search'),search=el('input');search.type='search';search.placeholder='搜尋頁面與原始碼';search.setAttribute('aria-label','搜尋頁面');searchWrap.append(icon('search'),search);
 const tree=el('div',undefined,'page-tree');tree.setAttribute('role','tree');tree.setAttribute('aria-label','系統架構頁面樹');
 const sideFoot=el('div',undefined,'sidebar-footer');sideFoot.append(el('span',`來源 ${map.codeSnapshot.revision.slice(0,8)}`));const sideContent=el('div',undefined,'sidebar-content');sideContent.id='architecture-directory';sideContent.append(searchWrap,tree,sideFoot);sidebar.append(sideHead,sideContent);
 const stage=el('div',undefined,'explorer-stage board-stage');
 const controls=$('#architecture-controls');
 const menu=button('',()=>toggleSidebar(!sidebarOpen),'secondary menu-toggle');
 menu.append(icon('sidebar'));
 menu.setAttribute('aria-controls',sideContent.id);
 sideHead.append(menu);
 const explain=button('',()=>toggleInspector(),'secondary detail-toggle');
 explain.append(icon('details'),el('span','圖文並排'));
 explain.setAttribute('aria-label','圖文並排：零件說明');
 explain.setAttribute('aria-controls','architecture-inspector');
 explain.title='切換白板與零件說明並排檢視';
 const commandButton=button('',()=>openCommand(),'command-trigger secondary');
 commandButton.setAttribute('aria-label','搜尋並跳到頁面');
 commandButton.title='搜尋頁面';
 commandButton.append(icon('search'),el('span','搜尋頁面'),el('kbd','⌘K'));
 const draftButton=button('',launchDraft,'secondary draft-launch');
 draftButton.title='設計草稿';draftButton.setAttribute('aria-label','開啟設計草稿');
 draftButton.append(icon('draft'),el('span','設計草稿'));
 controls.replaceChildren(draftButton,commandButton,explain);
 let closeDraft=null;
 function launchDraft(){
  if(closeDraft||!draftOwner||currentPage().kind==='code')return;
  stop();renderPlayer();draw();
  const pageId=current,startingGraph=board.draftSnapshot();
  closeDraft=openDesignDraft({key:[draftOwner,map.repo??null,map.pathPrefix??'',pageId],name:currentPage().name,seed:()=>startingGraph,onClose(){
   closeDraft=null;
   if(current===pageId)history.replaceState(history.state,'',pageHash(current));
   (isFullscreen()?canvas.querySelector('.rf-draft-open'):draftButton)?.focus({preventScroll:true});
  }});
  history.replaceState(history.state,'',pageHash(current)+'&draft=1');
 }

 const title=el('h1',undefined,'board-accessible-title');
 const player=el('section',undefined,'flow-player board-flow-player');player.setAttribute('aria-label','流程教學');
 const body=el('div',undefined,'explorer-body board-body'),surface=el('div',undefined,'board-surface');
 let fullscreenPending=false;
 const canvas=el('div',undefined,'infinite-board');canvas.id='infinite-board';canvas.setAttribute('aria-label','可平移縮放的無限白板');
 const source=el('section',undefined,'source-reader board-source');source.hidden=true;
 const selectedCount=el('div',undefined,'board-hint selection-count');
 selectedCount.hidden=true;
 selectedCount.setAttribute('role','status');
 const catalog=el('details',undefined,'board-directory');catalog.append(el('summary','本頁零件與資料目錄'));const catalogBody=el('div');catalog.append(catalogBody);
 const inspector=el('aside',undefined,'architecture-inspector board-inspector');inspector.id='architecture-inspector';inspector.setAttribute('aria-label','零件詳細說明');
 const status=el('div',undefined,'board-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 catalog.append(status);surface.append(canvas,source,selectedCount,catalog);body.append(surface,inspector);stage.append(title,player,body);panel.append(sidebar,stage);
 const board=mountBoard(canvas,{
  onToggleFullscreen:toggleFullscreen,onDraft:draftOwner?launchDraft:undefined,
  onBack:goBack,
  onNodeSelect(n){if(n.stepIndex!==undefined){stop();step=n.stepIndex;renderPlayer();}inspectItem(n);linkedPageId=pages.has(cardPageId(n))?cardPageId(n):null;if(linkedPageId){for(const p of pageAncestors(pages,linkedPageId))expanded.add(p.id);renderTree();}draw();},
  onNodeHover(n){hoveredPageId=n?cardPageId(n):null;syncTreeHighlight();},
  onNodeOpen(n){if(n.type==='source-reference'){inspectItem(n);return;}const id=cardPageId(n);if(pages.has(id))go(id);},
  onEdgeSelect(e){stop();renderPlayer();inspectItem({...e,type:e.type==='sequence'?'step-transition':'connection'});},
  onSelectionChange(items){const count=Array.isArray(items)?items.length:items?.nodes?.length??0;selectedCount.textContent=count?`已框選 ${count} 個零件`:'';selectedCount.hidden=!count||currentPage().kind==='code';},
 });
 function isFullscreen(){
  return document.fullscreenElement===body||body.classList.contains('board-viewport-fill');
 }
 function fillViewport(enabled){
  body.classList.toggle('board-viewport-fill',enabled);
  document.body.classList.toggle('board-fill-active',enabled);
 }
 async function exitFullscreen(){
  if(document.fullscreenElement===body){
   await document.exitFullscreen();
  }else if(body.classList.contains('board-viewport-fill')){
   fillViewport(false);
   draw();
  }
 }
 async function toggleFullscreen(){
  if(fullscreenPending)return;
  if(isFullscreen()){
   await exitFullscreen().catch(()=>{});
   return;
  }
  fullscreenPending=true;
  try{
   if(document.fullscreenEnabled&&body.requestFullscreen)await body.requestFullscreen();
   else{
    fillViewport(true);
    draw();
   }
  }catch{
   if(!isFullscreen()&&body.isConnected&&currentPage().kind!=='code'){
    fillViewport(true);
    draw();
   }
  }finally{
   fullscreenPending=false;
  }
 }
 function fullscreenChanged(){
  if(!body.isConnected)return;
  if(isFullscreen()&&currentPage().kind==='code'){
   void exitFullscreen().catch(()=>{});
   return;
  }
  draw();
 }
 function viewportEscape(event){
  if(!closeDraft&&event.key==='Escape'&&!command.open&&isFullscreen()){
   event.preventDefault();
   void exitFullscreen().catch(()=>{});
  }
 }
 function toggleSidebar(open){
  if(!open&&sidebar.contains(document.activeElement))menu.focus({preventScroll:true});
  sidebarOpen=open;
  sideContent.hidden=!open;
  panel.classList.toggle('sidebar-hidden',!open);
  sidebar.classList.toggle('mobile-open',open);
  menu.setAttribute('aria-expanded',String(open));
  menu.title=open?'收起架構目錄':'展開架構目錄';
  menu.setAttribute('aria-label',menu.title);
 }
 function toggleInspector(open?){
  const wasOpen=panel.classList.contains('inspector-open');
  const next=open??!wasOpen;
  panel.classList.toggle('inspector-open',next);
  explain.setAttribute('aria-expanded',String(next));
  if(next!==wasOpen)board.setInspectorOpen(next);
 }
 function inspectItem(item){
  const same=selected?.id===item.id&&selected?.type===item.type;
  const open=!same||!panel.classList.contains('inspector-open');
  selected=item;
  if(open)renderInspector(item);
  toggleInspector(open);
 }
 function stop(){playing=false;clearTimeout(timer);timer=null;}
 function currentPage(){return pages.get(current);}
 function hasPreviousPage(){return history.state?.hubBoardPrevious===true;}
 function goBack(){
  if(hasPreviousPage())history.back();
  else if(currentPage().parent)go(currentPage().parent,{replace:true});
 }
 function go(id,{replace=false,syncCanvas=false}={}){
  if(!pages.has(id))return;
  closeDraft?.();
  const replaceEntry=replace||id===current;
  stop();current=id;selected=null;linkedPageId=null;hoveredPageId=null;step=-1;
  if(currentPage().flowId)activeFlow=flows.find(f=>f.id===currentPage().flowId)??flows[0];
  for(const p of pageAncestors(pages,id))expanded.add(p.id);
  if(replaceEntry)history.replaceState(history.state,'',pageHash(id));
  else history.pushState({...history.state,hubBoardPrevious:true},'',pageHash(id));
  if(mobile.matches)toggleSidebar(false);
  toggleInspector(false);
  render(syncCanvas);transitionAnimation?.cancel();if(!reduced.matches)transitionAnimation=surface.animate([{opacity:.4,transform:'scale(.975) translateY(6px)'},{opacity:1,transform:'scale(1) translateY(0)'}],{duration:280,easing:'cubic-bezier(.16,1,.3,1)'});
 }
 function restore(){const q=new URLSearchParams(location.hash.slice(1));let id=q.get('page');
  if(!pages.has(id)){const level=Number(q.get('level')),sid=q.get('service')??atlas.services[0]?.id,mid=q.get('module'),symbol=q.get('selected');id=level===4&&map.symbols[symbol]?`code:${symbol}`:level===4&&modules.has(mid)?mid:level===3?`service:${sid}`:level===2?`flow:${q.get('flow')??flows[0]?.id}`:level===1?servicePage?.id:'home';}
  go(pages.has(id)?id:'home',{replace:true});
 }
 function toggleBranch(id,control){
  if(expanded.has(id))expanded.delete(id);else expanded.add(id);
  renderTree();
  tree.querySelector(`[data-page-id="${CSS.escape(id)}"] .${control}`)?.focus({preventScroll:true});
 }
 function renderTree(){
  tree.replaceChildren();const query=search.value.trim();
  if(query){const hits=searchPages(pages,query);tree.removeAttribute('role');if(!hits.length)tree.append(el('p','找不到頁面，請試試模組或函式名稱。','empty'));for(const p of hits){const b=button('',()=>{search.value='';go(p.id);},'tree-search-result');b.append(icon(p.kind==='function'?'code':'folder'),el('strong',p.name),el('small',pageAncestors(pages,p.id).slice(0,-1).map(x=>x.name).join(' / ')));tree.append(b);}return;}
  tree.setAttribute('role','tree');
  function row(id,depth,parent){const p=pages.get(id),item=el('div',undefined,'tree-item');item.setAttribute('role','treeitem');item.setAttribute('aria-level',String(depth+1));if(p.children.length)item.setAttribute('aria-expanded',String(expanded.has(id)));const line=el('div',undefined,'tree-row'+(id===current?' current':''));line.dataset.pageId=id;line.style.setProperty('--tree-depth',String(depth));
   if(p.children.length){const toggle=button('',()=>toggleBranch(id,'tree-expander'),'tree-expander');toggle.setAttribute('aria-label',`${expanded.has(id)?'收合':'展開'} ${p.name}`);toggle.setAttribute('aria-expanded',String(expanded.has(id)));toggle.append(icon('arrow'));line.append(toggle);}else line.append(el('span','','tree-spacer'));
   const active=id===current,branch=Boolean(p.children.length);
   const b=button('',()=>{
    if(!active)go(id);
    else if(branch)toggleBranch(id,'tree-page');
   },'tree-page');b.append(icon(['function','code'].includes(p.kind)?'code':p.kind==='flows'||p.kind==='flow'?'message':p.kind==='service'?'server':'folder'),el('span',p.name));b.title=p.detail?.path??p.name;b.setAttribute('aria-label',`開啟頁面 ${p.name}`);if(active){
    b.setAttribute('aria-current','page');
    if(branch){
     b.setAttribute('aria-expanded',String(expanded.has(id)));
     b.setAttribute('aria-label',`${expanded.has(id)?'收合':'展開'} ${p.name}`);
    }
   }line.append(b);item.append(line);parent.append(item);
   if(p.children.length&&expanded.has(id)){const group=el('div',undefined,'tree-children');group.setAttribute('role','group');item.append(group);for(const child of p.children)row(child,depth+1,group);}
  }
  row('home',0,tree);syncTreeHighlight();queueMicrotask(()=>tree.querySelector('.tree-row.current')?.scrollIntoView({block:'nearest',behavior:reduced.matches?'instant':'smooth'}));
 }
 function positions(items,cols=3,startY=110){return items.map((n,i)=>({...n,x:60+(i%cols)*308,y:startY+Math.floor(i/cols)*146,w:222,h:76}));}
 function pageCard(id,overrides={}){const p=pages.get(id);return {...p.detail,id:p.id,name:p.name,description:p.description,pageId:p.id,serviceId:p.serviceId,symbolId:p.kind==='function'?p.symbolId:undefined,type:p.kind,...overrides};}
 function graph(){const p=currentPage();let nodes=[],edges=[],bounds=[];
  if(p.kind==='overview'){
   if(contextNodes.length){
    nodes=positions(contextNodes.map(n=>({...n,pageId:n.pageId??`context:${n.id}`}))).map((n,i)=>({...n,...Object.fromEntries(['x','y','w','h'].filter(k=>Number.isFinite(contextNodes[i][k])).map(k=>[k,contextNodes[i][k]]))}));
    edges=(presentation.contextEdges??[]).map(([from,to,label],i)=>({id:`context-${i}`,from,to,label,protocol:label.includes('HTTPS')?'HTTPS':'使用關係',type:'context-edge'}));
    bounds=presentation.bounds??[];
   }else{
    const ids=p.children.filter(id=>['service','services'].includes(pages.get(id).kind));
    if(!servicePage)ids.sort((a,b)=>Number(pages.get(a).serviceId==='root')-Number(pages.get(b).serviceId==='root'));
    nodes=positions(ids.map(id=>pageCard(id,{id:pages.get(id).serviceId??id})),3,90);
    const visible=new Set(nodes.map(n=>n.id));
    edges=atlas.connections.filter(e=>visible.has(e.from)&&visible.has(e.to));
   }
  }else if(p.kind==='services'){
   let nextY=Math.max(70,...servicePage.groups.map(([,ids,layout])=>layout?layout.y+Math.ceil(ids.length/layout.columns)*140+44:0));
   const shown=new Set(servicePage.direct);
   for(const [label,members,layout] of servicePage.groups){
    // Older snapshots serialized the fallback section as [id, service] pairs.
    const ids=members.map(member=>Array.isArray(member)?member[0]:member)
     .filter(id=>services.has(id)&&!shown.has(id)&&shown.add(id));
    if(!ids.length)continue;
    const {x,y,columns,tone} = layout??{x:30,y:nextY,columns:3};
    ids.forEach((id,index)=>nodes.push(pageCard('service:'+id,{
     id,x:x+16+index%columns*294,y:y+48+Math.floor(index/columns)*140,w:214,h:76,
    })));
    const h=140*Math.ceil(ids.length/columns)-6;
    bounds.push({id:'group-'+label,label,tone,x,y,w:246+(columns-1)*294,h});
    if(!layout)nextY+=h+50;
   }
   const visible=new Set(nodes.map(n=>n.id));edges=atlas.connections.filter(e=>visible.has(e.from)&&visible.has(e.to));
  }else if(p.kind==='service'){
   nodes=positions(p.children.map(id=>pageCard(id)));const byPath=new Map(nodes.map(n=>[modules.get(n.id)?.path,n.id]));edges=(atlas.imports??[]).filter(im=>byPath.has(im.from)&&byPath.has(im.to)).map((im,i)=>({id:'import-'+i,from:byPath.get(im.from),to:byPath.get(im.to),label:'import',protocol:'靜態模組依賴',description:'import 表示來源依賴，不代表實際呼叫順序。',sources:[{path:im.from,line:im.line}]}));
  }else if(p.kind==='module'){
   nodes=positions(p.children.map(id=>pageCard(id,pages.get(id).kind==='code'?{subtitle:p.detail.path}:{})));if(!nodes.length)nodes=positions([{...p.detail,id:'reference:'+p.id,type:'source-reference',name:'來源設定與用途',description:p.detail.description,subtitle:p.detail.path,actionLabel:'查看來源與說明'}],1,90);const byName=new Map(nodes.filter(n=>n.pageId).map(n=>[pages.get(n.pageId).detail.name,n.id]));edges=(atlas.calls??[]).filter(c=>c.path===p.detail.path&&byName.has(c.from)).flatMap((c,i)=>{const target=[...byName.keys()].find(name=>name===c.callee||name===c.from.split('.').slice(0,-1).concat(c.callee).join('.'));return target?[{id:'call-'+i,from:byName.get(c.from),to:byName.get(target),label:'靜態呼叫候選',protocol:'本地函式',sources:[{path:c.path,line:c.line}]}]:[];});
  }else if(p.kind==='function'){
   nodes=positions([pageCard(p.children[0],{subtitle:`${p.detail.path}:${p.detail.startLine}–${p.detail.endLine}`,description:'打開唯讀原碼頁，查看真實行號、參數與程式。',name:'閱讀 '+p.detail.name+' 原始碼',symbolId:undefined})],1,90);
  }else if(p.kind==='flows'){nodes=positions(p.children.map(id=>pageCard(id)),3,90);}
  else if(p.kind==='flow'){
   nodes=positions(activeFlow.steps.map(([sid,name,description,subtitle],i)=>({...services.get(sid),id:'step-'+i,type:'flow-step',name,description,subtitle,pageId:'service:'+sid,serviceId:sid,stepIndex:i})),3,90);
   edges=nodes.slice(0,-1).map((n,i)=>({id:'sequence-'+i,from:n.id,to:nodes[i+1].id,label:`步驟 ${i+1} → ${i+2}`,description:activeFlow.steps[i+1][2],protocol:activeFlow.steps[i+1][3],type:'sequence',fromName:n.name,toName:nodes[i+1].name,sources:services.get(activeFlow.steps[i+1][0])?.sources??[]}));
  }else if(p.kind==='context'){
   const ids=(p.detail.pages??[]).filter(id=>pages.has(id));nodes=positions(ids.map(id=>pageCard(id)),3,90);
  }
  const lookup=new Map(nodes.map(n=>[n.id,n]));edges=edges.map(e=>({...e,fromName:e.fromName??lookup.get(e.from)?.name,toName:e.toName??lookup.get(e.to)?.name}));
  if(workFocus){const focus=new Set(workFocus.components??[]);nodes=nodes.map(n=>({...n,workMatched:focus.has(n.serviceId??n.id)||focus.has(presentation.workAliases?.[n.id])}));}
  return {nodes,edges,bounds,dense:p.kind==='services'};
 }
 function draw(syncCanvas=false,g=graph()){board.render({pageId:current,...g,fullscreen:isFullscreen(),canGoBack:hasPreviousPage()||Boolean(currentPage().parent),backLabel:hasPreviousPage()?'返回上一張白板':'返回上層白板',activeStep:step,playing,highlightedPageId:hoveredPageId??linkedPageId,highlightNodeIds:g.nodes.filter(n=>[hoveredPageId,linkedPageId].filter(Boolean).includes(cardPageId(n))).map(n=>n.id),selectedNodeId:selected?.id},{sync:syncCanvas});}
 function field(label,value){if(!value)return;const section=el('section',undefined,'detail-field');section.append(el('h3',label),el('p',value));inspector.append(section);}
 function sourceLink(s){
  const line=s.line??s.startLine??1,m=atlas.modules.find(m=>m.path===s.path);
  const sid=m?.sourceId??m?.symbolIds.find(id=>map.symbols[id].startLine<=line&&map.symbols[id].endLine>=line);
  if(sid)return button(`${s.path}:${line} · 本機快照`,()=>go('code:'+sid),'source-link local-source');
  if(!map.repo||!m||(!m.sourceId&&!m.symbolIds.length))return el('span',`${s.path}:${line}`,'source-link');
  const a=el('a',`${s.path}:${line} · GitHub 參考`,'source-link');
  a.href=`https://github.com/${map.repo}/blob/${encodeURIComponent(map.ref??'HEAD')}/${((map.pathPrefix??'')+s.path).split('/').map(encodeURIComponent).join('/')}#L${line}`;
  a.target='_blank';a.rel='noopener noreferrer';return a;
 }
 function renderInspector(n){inspector.replaceChildren();const close=button('關閉說明',()=>{toggleInspector(false);explain.focus();},'inspector-close');inspector.append(close);const p=currentPage(),item=n??p.detail??{name:p.name,description:p.description};
  inspector.append(el('span',n?.type==='connection'?'串接契約':p.kind==='code'?'原碼頁':'架構說明','detail-type'),el('h2',item.title??item.name??item.label));
  if(item.description)inspector.append(el('p',item.description,'detail-lead'));
  if(item.type==='connection'){field('誰送給誰',`${item.fromName??services.get(item.from)?.name??item.from} → ${item.toName??services.get(item.to)?.name??item.to}`);field('協議',item.protocol);}
  if(item.type==='step-transition'){field('教學步驟順序',`${item.fromName} → ${item.toName}`);field('真正呼叫方向',presentation.flowDirection??'編號是閱讀順序，來源連線另列於目錄。');}
  field('設計目的',item.why??(p.kind==='overview'?presentation.why:undefined));
  const io=el('div',undefined,'io-pair');
  for(const [label,text] of [['輸入',item.input??(p.kind==='overview'?presentation.input:undefined)],['輸出',item.output]]){
   if(!text)continue;
   const box=el('div');box.append(el('h3',label),el('p',text));io.append(box);
  }
  if(io.childElementCount)inspector.append(io);
  field('錯誤處理',item.errors);
  const destination=n&&n.type!=='source-reference'?cardPageId(n):null;if(destination&&pages.has(destination)&&destination!==current)inspector.append(button('打開這個零件的白板',()=>go(destination),'primary-action'));
  const id=item.serviceId??(services.has(item.id)?item.id:p.serviceId),connected=atlas.connections.filter(e=>e.from===id||e.to===id);if(connected.length){const section=el('section',undefined,'detail-field');section.append(el('h3','跟誰相連'));for(const e of connected)section.append(button(`${services.get(e.from)?.name??e.from} → ${services.get(e.to)?.name??e.to}`,()=>{inspectItem({...e,type:'connection'});},'connection-link'));inspector.append(section);}
  const sources=item.sources??(item.path?[{path:item.path,line:item.startLine??1}]:[]);if(sources.length){const s=el('section',undefined,'detail-field');s.append(el('h3','來源與行號'),el('p','本機快照可直接讀；GitHub 參考版本可能不同。','source-caveat'));sources.slice(0,5).forEach(x=>s.append(sourceLink(x)));inspector.append(s);}
  if(item.params)field('函式參數',item.params.join(', ')||'無明列參數');
  const work=snapshot.items.filter(i=>i.components?.some(c=>[id,presentation.workAliases?.[id]].includes(c)));if(work.length){const s=el('section',undefined,'detail-field');s.append(el('h3','相關工作回報'));work.slice(0,4).forEach(i=>s.append(button(i.subject,()=>onItem(i),'connection-link')));inspector.append(s);}
  field('版本與界線',`${map.codeSnapshot.revision.slice(0,12)}${map.codeSnapshot.dirty?' · 建置時有未提交變更':''}；來源快照不代表服務已部署。`);
 }
 function renderCode(){const p=currentPage(),token=++request;source.hidden=p.kind!=='code';canvas.hidden=p.kind==='code';selectedCount.hidden=true;if(p.kind!=='code')return;if(isFullscreen())void exitFullscreen().catch(()=>{});const s=p.detail;source.replaceChildren();const head=el('div',undefined,'source-reader-heading');const back=button('← 返回',goBack,'secondary source-back');head.append(back,el('span',s.language??'source','source-language'),el('h2',s.title??s.name),el('p',`${s.path} · L${s.startLine}–${s.endLine}`),el('p','唯讀來源快照 · 可左右捲動 · 行號對應原檔','source-caveat'));const pre=el('pre','正在讀取受保護的原始碼…','code-snapshot');source.append(head,pre);
  api('/api/code/'+encodeURIComponent(p.symbolId)).then(value=>{if(token!==request||current!==p.id)return;pre.replaceChildren();value.code.split('\n').forEach((line,i)=>{const row=el('span',undefined,'code-line');row.append(el('span',String(value.startLine+i),'line-number'),el('code',line));pre.append(row);});head.append(el('p',`SHA-256 ${value.fileHash}`,'source-caveat'));}).catch(()=>{if(token===request){pre.textContent='讀取失敗，請確認登入後重試。';source.append(button('重試原碼',renderCode,'secondary'));}});
 }
 function renderCatalog(g){catalogBody.replaceChildren();catalog.hidden=currentPage().kind==='code';for(const n of g.nodes){const b=button('',()=>{if(n.type==='source-reference'){inspectItem(n);}else go(cardPageId(n));},'module-row');b.append(icon(n.symbolId?'code':'folder'),el('span',n.name),el('span','打開白板'));catalogBody.append(b);}if(['services','flow'].includes(currentPage().kind)){const d=el('details');d.append(el('summary',presentation.flowDirection?'所有服務的真正呼叫方向':'服務與來源連線'));for(const e of atlas.connections){const b=button('',()=>{inspectItem({...e,type:'connection'});},'connection-row');b.append(el('strong',`${services.get(e.from)?.name} → ${services.get(e.to)?.name}`),el('span',e.protocol));d.append(b);}catalogBody.append(d);}
  if(currentPage().kind==='services'){const d=el('details');d.append(el('summary',`資料表 · ${atlas.tables.length}`));for(const t of atlas.tables)d.append(button(t.name,()=>{inspectItem(t);},'module-row'));catalogBody.append(d);}
  if(currentPage().kind==='flow'){const d=el('details');d.append(el('summary',`訊息種類 · ${atlas.messages.length}`));for(const m of atlas.messages)d.append(button(m.title,()=>{inspectItem(m);},'module-row'));catalogBody.append(d);}
 }
 function renderPlayer(){const active=(document.activeElement as HTMLElement | null)?.dataset.playerControl;player.replaceChildren();player.hidden=currentPage().kind!=='flow';if(player.hidden)return;
  const bar=el('div',undefined,'player-bar');const play=button(playing?'暫停':'播放流程',()=>{if(playing){stop();renderPlayer();draw();}else startFlow();},'play-button');play.dataset.playerControl='play';play.prepend(icon(playing?'pause':'play'));const pick=el('select');pick.dataset.playerControl='flow';pick.setAttribute('aria-label','選擇教學流程');for(const f of flows){const o=el('option',f.name);o.value=f.id;pick.append(o);}pick.value=activeFlow.id;pick.addEventListener('change',()=>go('flow:'+pick.value));
  const prev=button('上一步',()=>manualStep(Math.max(0,step-1)),'step-navigation'),next=button('下一步',()=>manualStep(Math.min(activeFlow.steps.length-1,step+1)),'step-navigation');prev.dataset.playerControl='previous';next.dataset.playerControl='next';prev.disabled=step<=0;next.disabled=step>=activeFlow.steps.length-1;bar.append(play,pick,prev,next);player.append(bar);
  const seq=el('div',undefined,'player-sequence');activeFlow.steps.forEach((s,i)=>{const b=button('',()=>manualStep(i),'step-chip'+(step===i?' active':''));b.dataset.playerControl='step-'+i;b.append(el('span',String(i+1)),el('span',s[1]));seq.append(b);});const cap=el('div',undefined,'player-caption');cap.setAttribute('aria-live','polite');cap.append(el('strong',step>=0?activeFlow.steps[step][1]:'教學步驟先後 · 非即時流量'),el('span',step>=0?activeFlow.steps[step][2]:activeFlow.description));player.append(seq,cap);if(active)player.querySelector(`[data-player-control="${active}"]:not(:disabled)`)?.focus({preventScroll:true});
 }
 function inspectStep(){const s=activeFlow.steps[step];if(s){selected={...services.get(s[0]),id:'step-'+step,type:'flow-step',serviceId:s[0],pageId:'service:'+s[0],stepIndex:step,name:s[1],description:s[2]};renderInspector(selected);}}
 function manualStep(i){stop();step=i;renderPlayer();draw();inspectStep();}
 function tick(){if(!playing)return;step++;if(step>=activeFlow.steps.length){stop();step--;renderPlayer();draw();return;}renderPlayer();draw();inspectStep();timer=setTimeout(tick,2400);}
 function startFlow(){stop();if(step<0||step>=activeFlow.steps.length-1)step=-1;playing=true;renderPlayer();tick();}
 function render(syncCanvas=false){title.textContent=currentPage().name;
  draftButton.hidden=!draftOwner||currentPage().kind==='code';
  panel.dataset.page=current;renderTree();renderPlayer();renderCode();const g=graph();draw(syncCanvas,g);renderCatalog(g);renderInspector(selected);status.textContent=`全站共 ${pages.size} 頁 · ${atlas.modules.length} 個模組 · ${Object.keys(map.symbols).length} 個函式`;
 }
 function syncTreeHighlight(){for(const row of tree.querySelectorAll('.tree-row')){row.classList.toggle('canvas-linked',row.dataset.pageId===linkedPageId);row.classList.toggle('canvas-hovered',row.dataset.pageId===hoveredPageId);}}
 function hoverTreePage(id){if(hoveredPageId===id)return;hoveredPageId=id;syncTreeHighlight();draw();}
 tree.addEventListener('pointerover',event=>{const row=event.target.closest('.tree-row');if(row)hoverTreePage(row.dataset.pageId);});
 tree.addEventListener('pointerleave',()=>hoverTreePage(null));
 tree.addEventListener('focusin',event=>{const row=event.target.closest('.tree-row');if(row)hoverTreePage(row.dataset.pageId);});
 const command=el('dialog',undefined,'command-palette');command.id='architecture-command';command.setAttribute('aria-label','搜尋並跳到架構頁面');commandButton.setAttribute('aria-controls',command.id);commandButton.setAttribute('aria-haspopup','dialog');commandButton.setAttribute('aria-expanded','false');
 const commandHead=el('div',undefined,'command-head'),commandInput=el('input');commandInput.type='search';commandInput.placeholder='搜尋零件、模組、函式…';commandInput.setAttribute('aria-label','命令面板搜尋');commandInput.setAttribute('role','combobox');commandInput.setAttribute('aria-expanded','true');commandInput.setAttribute('aria-controls','command-results');commandInput.setAttribute('aria-autocomplete','list');const commandClose=button('Esc',()=>command.close(),'command-close');commandClose.setAttribute('aria-label','關閉命令面板');commandHead.append(icon('search'),commandInput,commandClose);
 const commandResults=el('div',undefined,'command-results');commandResults.id='command-results';commandResults.setAttribute('role','listbox');commandResults.setAttribute('aria-label','符合的架構頁面');const commandFooter=el('div',undefined,'command-footer');commandFooter.append(el('span','↑ ↓ 選擇　↵ 打開頁面'),el('span','⌘K / Ctrl K'));command.append(commandHead,commandResults,commandFooter);document.body.append(command);
 let commandHits=[],commandIndex=0,returnFocus=null,commandNavigating=false;
 function renderCommand(){const q=commandInput.value.trim();commandHits=q?searchPages(pages,q,18):(presentation.shortcuts??['home','flows',...atlas.services.slice(0,4).map(s=>'service:'+s.id)]).map(id=>pages.get(id)).filter(Boolean);commandIndex=Math.max(0,Math.min(commandIndex,commandHits.length-1));commandResults.replaceChildren();
  if(!commandHits.length){commandResults.append(el('p','找不到符合的頁面，請試試模組名稱或來源檔名。','command-empty'));commandInput.removeAttribute('aria-activedescendant');return;}
  const kinds={overview:'總覽',services:'主機',service:'服務',module:'模組',function:'函式',flows:'流程',flow:'教學',context:'系統'};
  commandHits.forEach((p,i)=>{const option=el('div',undefined,'command-option'+(i===commandIndex?' active':''));option.id='command-option-'+i;option.setAttribute('role','option');option.setAttribute('aria-selected',String(i===commandIndex));const face=icon(p.kind==='function'?'code':p.kind==='service'?'server':'folder'),copy=el('span',undefined,'command-option-copy');copy.append(el('strong',p.name),el('small',p.detail?.path??pageAncestors(pages,p.id).slice(0,-1).map(x=>x.name).join(' / ')));option.append(face,copy,el('span',kinds[p.kind]??'頁面','command-kind'));option.addEventListener('click',()=>chooseCommand(i));option.addEventListener('pointermove',()=>{if(commandIndex===i)return;commandIndex=i;highlightCommand();});commandResults.append(option);});highlightCommand();
 }
 function highlightCommand(){for(const [i,option]of [...commandResults.querySelectorAll('[role=option]')].entries()){option.classList.toggle('active',i===commandIndex);option.setAttribute('aria-selected',String(i===commandIndex));}commandInput.setAttribute('aria-activedescendant','command-option-'+commandIndex);commandResults.querySelector('.active')?.scrollIntoView({block:'nearest'});}
 function openCommand(){if(command.open){command.close();return;}commandNavigating=false;returnFocus=document.activeElement;commandInput.value='';commandIndex=0;renderCommand();command.showModal();commandButton.setAttribute('aria-expanded','true');commandInput.focus();}
 function chooseCommand(index){const p=commandHits[index];if(!p)return;commandNavigating=true;command.close();onOpenArchitecture();go(p.id);queueMicrotask(()=>title.focus({preventScroll:true}));}
 title.tabIndex=-1;
 commandInput.addEventListener('input',()=>{commandIndex=0;renderCommand();});commandInput.addEventListener('keydown',event=>{if(event.isComposing)return;if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();commandIndex=Math.max(0,Math.min(commandHits.length-1,commandIndex+(event.key==='ArrowDown'?1:-1)));highlightCommand();}else if(event.key==='Enter'){event.preventDefault();chooseCommand(commandIndex);}});
 command.addEventListener('click',event=>{if(event.target===command){const r=command.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)command.close();}});
 command.addEventListener('close',()=>{commandButton.setAttribute('aria-expanded',String(command.open));if(commandNavigating)title.focus({preventScroll:true});else if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});});
 function commandKey(event){if(closeDraft)return;if(!event.isComposing&&(event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openCommand();}}
 window.addEventListener('keydown',commandKey);function reduceChanged(){if(reduced.matches)transitionAnimation?.cancel();}reduced.addEventListener('change',reduceChanged);
 tree.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;const line=event.target.closest('.tree-row');if(!line)return;event.preventDefault();const id=line.dataset.pageId,p=pages.get(id),visible=[...tree.querySelectorAll('.tree-row')].map(r=>r.dataset.pageId);let target=id;if(event.key==='ArrowRight'){if(p.children.length&&!expanded.has(id)){expanded.add(id);renderTree();}else target=p.children[0]??id;}else if(event.key==='ArrowLeft'){if(p.children.length&&expanded.has(id)){expanded.delete(id);renderTree();}else target=p.parent??id;}else if(event.key==='ArrowUp')target=visible[Math.max(0,visible.indexOf(id)-1)];else if(event.key==='ArrowDown')target=visible[Math.min(visible.length-1,visible.indexOf(id)+1)];else target=event.key==='Home'?visible[0]:visible.at(-1);queueMicrotask(()=>[...tree.querySelectorAll('.tree-row')].find(r=>r.dataset.pageId===target)?.querySelector('.tree-page')?.focus());});
 search.addEventListener('input',renderTree);
 function hashChanged(){const id=new URLSearchParams(location.hash.slice(1)).get('page');if(pages.has(id)&&id!==current)go(id,{replace:true});}
 function layoutChanged(){toggleSidebar(!mobile.matches);}
 document.addEventListener('fullscreenchange',fullscreenChanged);
 window.addEventListener('keydown',viewportEscape);
 window.addEventListener('hashchange',hashChanged);
 mobile.addEventListener('change',layoutChanged);
 const resumeDraft=new URLSearchParams(location.hash.slice(1)).get('draft')==='1';
 toggleSidebar(sidebarOpen);restore();
 if(resumeDraft)launchDraft();
 function openPage(id){
  if(!pages.has(id))return false;
  closeDraft?.();
  if(command.open){commandNavigating=true;command.close();}
  onOpenArchitecture();
  if(id!==current)go(id,{syncCanvas:true});
  else draw(true);
  title.focus({preventScroll:true});
  return true;
 }
 const architectureActions=createArchitectureActions({map,pages,flows,origin:location.origin,currentPage,openPage});
 return {
  architectureActions,
  openPage,
  update(data,item){snapshot=data;workFocus=item;if(!playing){draw();renderInspector(selected);}},
  showWork(item){workFocus=item;onClear();go(servicePage?.id??'home');},
  get scope(){return current;},
  destroy(){
   closeDraft?.();stop();request++;transitionAnimation?.cancel();
   document.removeEventListener('fullscreenchange',fullscreenChanged);
   window.removeEventListener('keydown',viewportEscape);
   fillViewport(false);
   window.removeEventListener('keydown',commandKey);
   window.removeEventListener('hashchange',hashChanged);
   mobile.removeEventListener('change',layoutChanged);
   reduced.removeEventListener('change',reduceChanged);
   command.remove();menu.remove();board.destroy();controls.replaceChildren();panel.replaceChildren();
   delete panel.dataset.page;
  },
 };
}
