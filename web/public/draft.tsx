import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlow,Background,Controls,Handle,Position,ConnectionMode,MarkerType,NodeResizer,getViewportForBounds} from '@xyflow/react';
import {Server,AppWindow,Database,Layers,ShieldCheck,Laptop,Mail,Timer,FileCode,MessageCircle,ArrowLeft,Undo2,Redo2,StickyNote,Group,Download,Upload,File,Link,Copy,Trash2,PenTool} from 'lucide-react';
import {siDiscord,siGithub} from 'simple-icons';
import {edgeTypes} from './board-edge.tsx';
import {exportedCanvas,importedCanvas,canvasColor,type Canvas} from './canvas-file.ts';
import {exportedDrawio,importedDrawio,drawioSignature} from './drawio-file.ts';
import {openDrawioEditor,drawioAvailable} from './drawio-embed.ts';
import {loadDraft} from './draft-store.ts';
import './draft.css';

const kinds={
 server:['服務',Server],frontend:['前端',AppWindow],storage:['資料庫',Database],queue:['佇列',Layers],
 security:['安全服務',ShieldCheck],workstation:['工作站',Laptop],messaging:['訊息服務',Mail],
 discord:['Discord',MessageCircle,siDiscord],github:['GitHub',FileCode,siGithub],timer:['計時器',Timer],source:['程式碼',FileCode],
 file:['檔案',File],link:['網址',Link],note:['註解',StickyNote],group:['分區',Group],
};
const sides={left:Position.Left,right:Position.Right,top:Position.Top,bottom:Position.Bottom};
const Resize=createContext(null);
const uuid=()=>crypto.randomUUID();

function DraftNode({id,data,selected}){
 const node=data.item,group=node.type==='group',note=node.kind==='note';
 const [caption,Icon,brand]=kinds[node.kind]??kinds.server;
 const resize=useContext(Resize);
 return <div className={'draft-shape '+(group?'draft-frame':note?'draft-note':'draft-component')} style={{borderColor:canvasColor(node.color)}} data-kind={node.kind} data-tone={node.tone} data-draft-node={id}>
  {(group||note)&&<NodeResizer isVisible={selected} minWidth={120} minHeight={group?100:60} onResizeEnd={(_,box)=>resize(id,box)}/>}
  {group?<strong className="frame-grip">{node.label||'分區'}</strong>:note?<div className="note-content">{node.text}</div>:<>
   <span className="draft-mark">{brand?<svg viewBox="0 0 24 24"><path fill="currentColor" d={brand.path}/></svg>:<Icon aria-hidden="true"/>}</span>
   <div><small>{node.caption??caption}</small><strong>{node.text??node.file??node.url}</strong></div>
  </>}
  {Object.entries(sides).map(([side,position])=><Handle key={side} id={side} type="source" position={position} aria-label={caption+'連接點'}/>)}
 </div>;
}
const nodeTypes={draft:DraftNode};
function flowNode(item){
 return {id:item.id,type:'draft',data:{item},position:{x:item.x,y:item.y},width:item.width,height:item.height,
  ariaLabel:item.text??item.label??item.file??item.url,dragHandle:item.type==='group'?'.frame-grip':undefined,zIndex:item.type==='group'?-2:0};
}
function flowEdge(edge){
 const color=canvasColor(edge.color)??'#a0a5af',arrow={type:MarkerType.ArrowClosed,color};
 return {id:edge.id,source:edge.fromNode,target:edge.toNode,sourceHandle:edge.fromSide??'right',targetHandle:edge.toSide??'left',
  label:edge.label,type:'signal',data:edge.routing,style:{stroke:color},markerStart:edge.fromEnd==='arrow'?arrow:undefined,markerEnd:edge.toEnd==='none'?undefined:arrow,className:edge.quietLabel?'draft-edge quiet-label':'draft-edge',
  labelStyle:{fill:'#3f2b24'},labelBgStyle:{fill:'#fffdf7',stroke:'#dfd1c1'},interactionWidth:22,ariaLabel:edge.label||'連線'};
}
function DraftEditor({store,name,close,dialog}){
 const api=useRef(null),input=useRef(null),fileInput=useRef(null),importRequest=useRef(0),surface=useRef(null);
 const [incoming,setIncoming]=useState(null),[importError,setImportError]=useState('');
 const [drawioBusy,setDrawioBusy]=useState(false),[notice,setNotice]=useState('');
 const [canvas,setCanvas]=useState(store.canvas),live=useRef(canvas);
 const [selection,select]=useState(null),[tool,setTool]=useState(''),[status,setStatus]=useState('已存於本機'),[failed,setFailed]=useState(false);
 const history=useRef({past:[],future:[],typing:null}),saveTicket=useRef(0),mounted=useRef(true);
 const item=canvas.nodes.find(n=>n.id===selection)??canvas.edges.find(e=>e.id===selection);
 const isEdge=Boolean(item?.fromNode),field=isEdge||item?.type==='group'?'label':item?.type==='file'?'file':item?.type==='link'?'url':'text';
 const pending=useRef(Promise.resolve()),unsaved=useRef(false);
 const first=useRef(null);
 if(!first.current)first.current={nodes:canvas.nodes.map(flowNode),edges:canvas.edges.map(flowEdge)};
 useEffect(()=>()=>{mounted.current=false;},[]);
 async function leave(){
  try{await pending.current;}catch{
   if(!window.confirm('草稿尚未儲存。要離開並捨棄尚未儲存的修改嗎？'))return;
  }
  close();
 }
 useEffect(()=>{
  const cancel=e=>{e.preventDefault();if(tool)setTool('');else void leave();};
  const beforeUnload=e=>{if(unsaved.current){e.preventDefault();e.returnValue='';}};
  dialog.addEventListener('cancel',cancel);
  window.addEventListener('beforeunload',beforeUnload);
  return ()=>{dialog.removeEventListener('cancel',cancel);window.removeEventListener('beforeunload',beforeUnload);};
 },[dialog,tool]);
 function persist(next){
  const ticket=++saveTicket.current;
  setStatus('儲存中…');
  unsaved.current=true;
  pending.current=store.save(next);
  pending.current.then(()=>{
   if(mounted.current&&ticket===saveTicket.current){unsaved.current=false;setStatus('已存於本機');setFailed(false);}
  },err=>{
   if(mounted.current&&ticket===saveTicket.current){setStatus(err.message?.includes('其他分頁')?err.message:'儲存失敗，請重試或匯出草稿');setFailed(true);}
  });
 }
 function apply(next){
  live.current=next;
  const flow=api.current;
  if(flow){
   flow.setNodes(old=>{
    const byId=new Map<string,any>(old.map(n=>[n.id,n]));
    return next.nodes.map(item=>{
     const existing=byId.get(item.id);
     if(existing?.data.item===item)return existing;
     return {...flowNode(item),selected:existing?.selected??false,measured:existing?.width===item.width&&existing?.height===item.height?existing.measured:undefined};
    });
   });
   flow.setEdges(old=>{
    const selected=new Set(old.filter(e=>e.selected).map(e=>e.id));
    return next.edges.map(e=>({...flowEdge(e),selected:selected.has(e.id)}));
   });
  }
  setCanvas(next);persist(next);
 }
 function commit(next,typing=null,reframe=false){
  const h=history.current;
  if(!typing||h.typing!==typing){h.past.push({doc:live.current,reframe});if(h.past.length>80)h.past.shift();}
  h.typing=typing;h.future=[];apply(next);
 }
 function travel(back){
  const h=history.current,from=back?h.past:h.future,to=back?h.future:h.past;
  if(!from.length)return;
  const {doc,reframe}=from.pop(),viewport=api.current?.getViewport()??live.current.viewport;
  h.typing=null;to.push({doc:{...live.current,viewport},reframe});
  apply({...doc,viewport:reframe?doc.viewport:viewport});
  if(reframe&&doc.viewport)api.current?.setViewport(doc.viewport);
  select(null);setTool('');
 }
 function choose(id){select(id);history.current.typing=null;}
 function updateNode(id,patch){
  const doc=live.current;
  commit({...doc,nodes:doc.nodes.map(n=>n.id===id?{...n,...patch}:n)});
 }
 function edit(value){
  const doc=live.current,key=isEdge?'edges':'nodes';
  commit({...doc,[key]:doc[key].map(n=>n.id===selection?{...n,[field]:value,...(isEdge?{quietLabel:false}:{})}:n)},selection);
 }
 function focusText(){requestAnimationFrame(()=>{input.current?.focus();input.current?.select();});}
 function place(event){
  if(!tool)return;
  const {x,y}=api.current.screenToFlowPosition({x:event.clientX,y:event.clientY});
  const group=tool==='group',note=tool==='note';
  const node={id:uuid(),type:group?'group':'text',kind:tool,x,y,width:group?340:210,height:group?220:note?104:76,
   [group?'label':'text']:kinds[tool][0]};
  const doc=live.current;
  commit({...doc,nodes:group?[node,...doc.nodes]:[...doc.nodes,node]});setTool('');choose(node.id);focusText();
 }
 function connect({source,target,sourceHandle,targetHandle}){
  if(!source||!target)return;
  const edge={id:uuid(),fromNode:source,toNode:target,fromSide:sourceHandle??'right',toSide:targetHandle??'left',label:''};
  const doc=live.current;commit({...doc,edges:[...doc.edges,edge]});choose(edge.id);focusText();
 }
 function move(_,node,dragged){
  const moved=new Map<string,{x:number;y:number}>((dragged?.length?dragged:[node]).map(n=>[n.id,n.position])),doc=live.current;
  if(!doc.nodes.some(n=>moved.has(n.id)&&(n.x!==moved.get(n.id).x||n.y!==moved.get(n.id).y)))return;
  commit({...doc,nodes:doc.nodes.map(n=>moved.has(n.id)?{...n,...moved.get(n.id)}:n)});
 }
 function remove(){
  if(!item)return;
  const doc=live.current;
  commit({...doc,nodes:doc.nodes.filter(n=>n.id!==selection),edges:doc.edges.filter(e=>e.id!==selection&&e.fromNode!==selection&&e.toNode!==selection)});select(null);
 }
 function duplicate(){
  if(!item||isEdge)return;
  const copy={...item,id:uuid(),x:item.x+30,y:item.y+30},doc=live.current;
  commit({...doc,nodes:[...doc.nodes,copy]});choose(copy.id);
 }
 async function readFile(event){
  const file=event.target.files?.[0];
  event.target.value='';
  if(!file)return;
  const request=++importRequest.current;
  setIncoming(null);setImportError('');
  try{
   const doc=importedCanvas(await file.text(),live.current.nodes,Object.keys(kinds));
   if(mounted.current&&request===importRequest.current)setIncoming({name:file.name,doc});
  }catch(error){
   if(mounted.current&&request===importRequest.current)setImportError('無法匯入：'+error.message);
  }
 }
 function importDrawing(){
  if(!incoming||!api.current)return;
  const doc=incoming.doc,box=surface.current.getBoundingClientRect();
  let viewport={x:0,y:0,zoom:1};
  if(doc.nodes.length){
   let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
   for(const n of doc.nodes){
    left=Math.min(left,n.x);top=Math.min(top,n.y);right=Math.max(right,n.x+n.width);bottom=Math.max(bottom,n.y+n.height);
   }
   viewport=getViewportForBounds({x:left,y:top,width:right-left,height:bottom-top},box.width,box.height,.1,1.2,.12);
  }
  live.current={...live.current,viewport:api.current.getViewport()};
  commit({...doc,viewport},null,true);api.current.setViewport(viewport);
  choose(null);setTool('');setIncoming(null);
 }
 async function editInDrawio(){
  if(drawioBusy)return;
  setDrawioBusy(true);setImportError('');setNotice('');
  try{
   if(!await drawioAvailable())throw Error('這個網站尚未安裝 draw.io 編輯器，請聯絡負責人');
   const doc=live.current;
   // 草稿沒被改過時，直接交回上次從 draw.io 存下的原始圖檔，保留 draw.io 特有的樣式。
   const xml=doc.drawio?.sig===drawioSignature(doc)?doc.drawio.xml:exportedDrawio(doc,name);
   const saved=await openDrawioEditor({host:dialog,xml,title:name});
   if(saved==null||!mounted.current)return;
   const back=await importedDrawio(saved,{knownNodes:doc.nodes,kinds:Object.keys(kinds)});
   const next:Canvas={nodes:back.nodes,edges:back.edges,viewport:api.current?.getViewport()??doc.viewport};
   next.drawio={xml:saved,sig:drawioSignature(next)};
   commit(next);choose(null);setTool('');
   setNotice(back.dropped?`已帶回 draw.io 的修改。有 ${back.dropped} 條沒有接上兩端的線段放不進草稿，仍保留在 draw.io 原始圖檔中，下次用 draw.io 開啟時會看到。`:'已帶回 draw.io 的修改，可以按「復原」回到修改前。');
  }catch(error){
   if(mounted.current)setImportError('draw.io：'+error.message);
  }finally{
   if(mounted.current)setDrawioBusy(false);
  }
 }
 function download(format){
  const drawio=format==='drawio';
  const content=drawio?exportedDrawio(live.current,name):JSON.stringify(exportedCanvas(live.current),null,2);
  const blob=new Blob([content],{type:drawio?'application/xml':'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name+' 設計草稿.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function shortcut(e){
  if(e.key==='Escape'&&tool){e.preventDefault();setTool('');return;}
  if(e.isComposing||e.target.matches('input,textarea,select'))return;
  const cmd=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
  if(cmd&&k==='z'){e.preventDefault();travel(!e.shiftKey);}
  else if(cmd&&k==='y'){e.preventDefault();travel(false);}
  else if(cmd&&k==='d'){e.preventDefault();duplicate();}
  else if(k==='delete'||k==='backspace'){e.preventDefault();remove();}
  else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Enter',' '].includes(e.key)){
   const nodeId=e.target.closest('.react-flow__node')?.dataset.id;
   const node=live.current.nodes.find(n=>n.id===nodeId);
   if(!node)return;
   e.stopPropagation();e.preventDefault();choose(node.id);
   if(e.key==='Enter'||e.key===' '){focusText();return;}
   const delta=e.shiftKey?20:5;
   updateNode(node.id,{x:node.x+({'ArrowLeft':-delta,'ArrowRight':delta}[e.key]??0),y:node.y+({'ArrowUp':-delta,'ArrowDown':delta}[e.key]??0)});
  }
 }
 return <div className="draft-studio" onKeyDownCapture={shortcut}>
  <header className="draft-head"><button onClick={leave}><ArrowLeft/>返回架構圖</button><h2>{name} <span>／ 設計草稿</span></h2>
   <span role="status" className={failed?'draft-error':''}>{status}</span>{failed&&<button onClick={()=>persist(live.current)}>重試儲存</button>}
   <input ref={fileInput} type="file" accept=".canvas" hidden onChange={readFile}/>
   <button title="匯入 JSON Canvas" onClick={()=>fileInput.current.click()}><Upload/>匯入</button>
   <button title="匯出 JSON Canvas" aria-label="匯出 JSON Canvas" onClick={()=>download('canvas')}><Download/>.canvas</button>
   <button title="匯出 draw.io 可編輯圖檔" aria-label="匯出 draw.io" onClick={()=>download('drawio')}><Download/>.drawio</button>
   <button className="draft-drawio" title="在 draw.io 編輯器中開啟這份草稿，按「儲存並離開」帶回" disabled={drawioBusy} onClick={editInDrawio}><PenTool/>{drawioBusy?'draw.io 開啟中…':'用 draw.io 編輯'}</button></header>
  {notice&&<div className="draft-import" role="status">{notice}<button onClick={()=>setNotice('')}>關閉</button></div>}
  {importError&&<div className="draft-import" role="alert">{importError}<button onClick={()=>setImportError('')}>關閉</button></div>}
  {incoming&&<div className="draft-import" role="group" aria-label="確認匯入"><span>{incoming.name} · {incoming.doc.nodes.length} 個節點，{incoming.doc.edges.length} 條連線。匯入後可按「復原」。</span>
   <button onClick={importDrawing}>取代目前草稿</button><button onClick={()=>setIncoming(null)}>取消</button></div>}
  <div className="draft-tools" role="toolbar" aria-label="繪圖工具">
   <select aria-label="新增元件" value={['note','group'].includes(tool)?'':tool} onChange={e=>setTool(e.target.value)}>
    <option value="">＋ 元件</option>{['server','frontend','storage','queue','messaging','security','workstation','discord','github'].map(k=><option key={k} value={k}>{kinds[k][0]}</option>)}</select>
   <button aria-pressed={tool==='note'} onClick={()=>setTool(tool==='note'?'':'note')}><StickyNote/>註解</button>
   <button aria-pressed={tool==='group'} onClick={()=>setTool(tool==='group'?'':'group')}><Group/>分區</button>
   <button aria-label="復原" title="復原 (⌘/Ctrl Z)" disabled={!history.current.past.length} onClick={()=>travel(true)}><Undo2/></button>
   <button aria-label="重做" title="重做 (⌘/Ctrl Shift Z)" disabled={!history.current.future.length} onClick={()=>travel(false)}><Redo2/></button>
   <span className="draft-hint">{tool?'點畫布放置'+kinds[tool][0]:'從元件邊緣的圓點拖曳即可連線'}</span>
  </div>
  <div ref={surface} className={'draft-surface'+(tool?' placing':'')}>
   <Resize.Provider value={(id,{x,y,width,height})=>updateNode(id,{x,y,width,height})}>
    <ReactFlow defaultNodes={first.current.nodes} defaultEdges={first.current.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
     onInit={instance=>{api.current=instance;}} defaultViewport={store.canvas.viewport} fitView={!store.canvas.viewport}
     connectionMode={ConnectionMode.Loose} deleteKeyCode={null} multiSelectionKeyCode={null} selectionKeyCode={null}
     onConnect={connect} onNodeDragStop={move} onPaneClick={e=>tool?place(e):choose(null)}
     onNodeClick={(e,n)=>tool?place(e):choose(n.id)} onEdgeClick={(e,edge)=>tool?place(e):choose(edge.id)}
     nodesDraggable={!tool} nodesConnectable={!tool} minZoom={.1} maxZoom={3} zoomOnDoubleClick={false}
     onMoveEnd={(e,viewport)=>{if(!e)return;const next={...live.current,viewport};live.current=next;persist(next);}}>
     <Background gap={22} color="#cdbba8"/><Controls orientation="horizontal" showInteractive={false}/>
    </ReactFlow>
   </Resize.Provider>
  </div>
  {item&&<div className="draft-properties"><label>{isEdge?'連線標籤':item.kind==='note'?'註解內容':item.type==='file'?'檔案路徑':item.type==='link'?'網址':'名稱'}
   {item.kind==='note'?<textarea ref={input} rows={2} value={item[field]} onChange={e=>edit(e.target.value)} onBlur={()=>{history.current.typing=null;}}/>:
   <input ref={input} value={item[field]??''} onChange={e=>edit(e.target.value)} onBlur={()=>{history.current.typing=null;}}/>}</label>
   {!isEdge&&<button onClick={duplicate} title="複製元件" aria-label="複製元件"><Copy/></button>}
   <button onClick={remove} title="刪除所選項目" aria-label="刪除所選項目"><Trash2/></button>
  </div>}
 </div>;
}

export function openDesignDraft({key,name,seed,onClose}){
 const dialog=document.createElement('dialog');dialog.className='design-draft';dialog.setAttribute('aria-label',name+' 設計草稿');
 (document.fullscreenElement??document.body).append(dialog);
 const root=createRoot(dialog);let active=true,store;
 function close(){
  if(!active)return;
  active=false;dialog.close();root.unmount();dialog.remove();store?.close();onClose();
 }
 dialog.addEventListener('cancel',e=>{if(!store){e.preventDefault();close();}});
 dialog.showModal();
 root.render(<p>正在開啟草稿…</p>);
 loadDraft(key,seed).then(result=>{
  if(!active){result.close();return;}
  store=result;root.render(<DraftEditor store={store} name={name} close={close} dialog={dialog}/>);
 }).catch(()=>{if(active)root.render(<div className="draft-load-error" role="alert">無法開啟本機草稿，請確認瀏覽器允許儲存資料。<button onClick={close}>返回架構圖</button></div>);});
 return close;
}
