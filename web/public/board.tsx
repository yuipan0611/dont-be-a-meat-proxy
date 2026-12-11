import React, {memo, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlow, Background, Controls, ControlButton, MiniMap, Handle, Position, MarkerType, SelectionMode, useNodesInitialized, getNodesBounds} from '@xyflow/react';
import {
 AppWindow, ArrowLeft, ArrowRight, Database, FileCode, FileText, FolderCode,
 Hand, KeyRound, Laptop, Mail, Map as MapIcon, MousePointer2, RotateCcw, Server, ShieldCheck, Timer, UserRound, Workflow,
} from 'lucide-react';
import {siDiscord, siGithub} from 'simple-icons';
import '@xyflow/react/dist/style.css';
import {edgeTypes} from './board-edge.tsx';
import './board.css';
export {openDesignDraft} from './draft.tsx';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const duration = () => reducedMotion() ? 0 : 280;
const fitOptions: any = {padding:'10%', maxZoom:1.2};

function readingViewport(bounds, viewportWidth, compact) {
 const margin=compact?24:38;
 const zoom=Math.max(.9,Math.min(1.1,(viewportWidth-margin*2)/bounds.width));
 const left=Math.max(margin,(viewportWidth-bounds.width*zoom)/2);
 return {x:left-bounds.x*zoom,y:(compact?102:111)-bounds.y*zoom,zoom};
}
function useMotionPreference() {
 const [reduce,setReduce]=useState(reducedMotion);
 useEffect(()=>{const query=window.matchMedia('(prefers-reduced-motion: reduce)'),change=()=>setReduce(query.matches);query.addEventListener('change',change);change();return()=>query.removeEventListener('change',change);},[]);
 return reduce;
}
function usePageVisible() {
 const [visible,setVisible]=useState(()=>!document.hidden);
 useEffect(()=>{const change=()=>setVisible(!document.hidden);document.addEventListener('visibilitychange',change);return()=>document.removeEventListener('visibilitychange',change);},[]);
 return visible;
}
const componentMarks = {
 person: {Icon:UserRound, kind:'workstation', label:'使用者'},
 mac: {Icon:Laptop, kind:'workstation', label:'工作站'},
 windows: {Icon:Laptop, kind:'workstation', label:'工作站'},
 client: {Icon:Laptop, kind:'workstation', label:'工作站'},
 vps: {Icon:Server, kind:'server', label:'主機'},
 gateway: {Icon:ShieldCheck, kind:'security', label:'網路入口'},
 validator: {Icon:ShieldCheck, kind:'security', label:'驗證服務'},
 'bank-proxy': {Icon:ShieldCheck, kind:'security', label:'權限代理'},
 'token-applier': {Icon:KeyRound, kind:'security', label:'憑證管理'},
 mail: {Icon:Mail, kind:'messaging', label:'訊息服務'},
 bridge: {Icon:Workflow, kind:'messaging', label:'訊息串接'},
 bot: {brand:siDiscord, kind:'discord', label:'Discord Bot'},
 discord: {brand:siDiscord, kind:'discord', label:'通訊平台'},
 github: {brand:siGithub, kind:'github', label:'程式碼平台'},
 clock: {Icon:Timer, kind:'timer', label:'計時服務'},
 web: {Icon:AppWindow, kind:'frontend', label:'Web 前端'},
 postgres: {Icon:Database, kind:'storage', label:'資料庫'},
 memory: {Icon:Database, kind:'storage', label:'記憶儲存'},
 ops: {Icon:Server, kind:'server', label:'維運服務'},
};
const sourceMark={Icon:FileText, kind:'source', label:'設定來源'};
const codeMark={Icon:FileCode, kind:'source', label:'原始碼'};
const functionMark={Icon:FileCode, kind:'source', label:'函式'};
const moduleMark={Icon:FolderCode, kind:'source', label:'程式模組'};
const flowMark={Icon:Workflow, kind:'messaging', label:'流程教學'};
const serviceMark={Icon:Server, kind:'server', label:'服務'};

function componentMark(node) {
 if(node.type==='source-reference')return sourceMark;
 if(node.type==='code')return codeMark;
 if(node.symbolId)return functionMark;
 if(node.type==='module')return moduleMark;
 if(node.type==='flow')return flowMark;
 const id=node.serviceId??node.id.replace(/^context:/,'');
 return componentMarks[id]??serviceMark;
}

function ComponentMark({mark}) {
 const {Icon,brand}=mark;
 if(brand)return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={brand.path}/></svg>;
 return <Icon aria-hidden="true"/>;
}

const PageCard = memo(function PageCard({data, selected}: any) {
 const n = data.original;
 const mark=componentMark(n);
 return <article className={`rf-page-card${selected ? ' is-selected' : ''}${data.active ? ' is-active' : ''}${data.highlighted ? ' is-highlighted' : ''}`} data-node={n.id} data-component={mark.kind} onPointerEnter={()=>data.hover(n)} onPointerLeave={()=>data.hover(null)}>
  <span className="rf-component-icon"><ComponentMark mark={mark}/></span>
  <div className="rf-card-heading">
   <span>{n.stepIndex!==undefined?`步驟 ${n.stepIndex+1} · ${mark.label}`:mark.label}</span>
   <h3 title={n.title??n.name}>{n.title??n.name}</h3>
  </div>
  <button type="button" className="rf-open-page nodrag nopan" title={n.actionLabel??'深入查看'} aria-label={n.actionLabel ? `${n.actionLabel}：${n.name}` : `打開 ${n.name} 的白板`} onClick={event => {event.stopPropagation();data.open(n);}}><ArrowRight aria-hidden="true"/></button>
  <Handle type="target" id="left" position={Position.Left}/><Handle type="source" id="right" position={Position.Right}/>
  <Handle type="target" id="top" position={Position.Top}/><Handle type="source" id="bottom" position={Position.Bottom}/>
  <Handle type="source" id="source-top" position={Position.Top}/><Handle type="source" id="source-left" position={Position.Left}/>
  <Handle type="target" id="target-bottom" position={Position.Bottom}/><Handle type="target" id="target-right" position={Position.Right}/>
 </article>;
});
const GroupFrame = memo(function GroupFrame({data}: any) {return <div className="rf-group-frame" data-tone={data.tone}><span>{data.label}</span></div>;});
const nodeTypes = {page:PageCard, boundary:GroupFrame};
const highlightedIds = (model,hovered) => new Set([...(model.highlightNodeIds??[]),...(model.highlightedPageId?[model.highlightedPageId]:[]),...(hovered?[hovered]:[])]);
const empty: Record<string, any> = {pageId:'initial',nodes:[],edges:[],bounds:[]};

function adaptNodes(model, previous, memory, callbacks, hover, highlights) {
 const prev = new Map<string, any>(previous.map(n => [n.id,n]));
 const frames = (model.bounds ?? []).map((b,i) => ({
  id:`__boundary:${b.id ?? i}`,type:'boundary',position:{x:b.x,y:b.y},data:{label:b.label,tone:b.tone},
  width:b.w,height:b.h,style:{width:b.w,height:b.h},selectable:false,draggable:false,connectable:false,focusable:false,zIndex:-10,
 }));
 const nodes = (model.nodes ?? []).map((n,i) => {
  const old = prev.get(n.id), position = memory.positions.get(n.id) ?? old?.position ?? {x:n.x ?? (i%3)*330,y:n.y ?? Math.floor(i/3)*210};
  const width = n.w ?? 222,height = n.h ?? 76;
  return {id:n.id,type:'page',position,data:{original:n,open:callbacks.onNodeOpen,hover,highlighted:highlights.has(n.id),active:n.stepIndex!==undefined&&n.stepIndex===model.activeStep},
   measured:old?.width===width&&old.height===height?old.measured:undefined,
   width,height,style:{width,height},selected:model.selectedNodeId!==undefined?n.id===model.selectedNodeId:Boolean(n.selected ?? old?.selected),connectable:false,ariaLabel:n.name,
   className:n.workMatched===false?'rf-work-dim':undefined,
  };
 });
 return [...frames,...nodes];
}
function adaptEdges(model, highlights, reduce, visible, previous=[]) {
 const prev=new Map<string, any>(previous.map(e=>[e.id,e]));
 const lookup = new Map<string, any>((model.nodes ?? []).map(n => [n.id,n]));
 return (model.edges ?? []).filter(e=>lookup.has(e.from)&&lookup.has(e.to)).map((e,i) => {
  const a=lookup.get(e.from),b=lookup.get(e.to), vertical=Math.abs((a.y??0)-(b.y??0))>Math.abs((a.x??0)-(b.x??0));
  const crossColumns=model.dense&&a.x!==b.x;
  const alongColumn=vertical&&!crossColumns;
  const sameColumnDetour=model.dense&&a.x===b.x&&Math.abs(b.y-a.y)>150;
  const id=e.id??`edge:${i}`,backwards=alongColumn?(b.y??0)<(a.y??0):(b.x??0)<(a.x??0);
  const active=Boolean(model.playing&&(e.id===`sequence-${model.activeStep}`||i===model.activeStep)),related=highlights.has(e.from)||highlights.has(e.to),bright=active||related;
  return {id,source:e.from,target:e.to,sourceHandle:sameColumnDetour?'source-left':alongColumn?(backwards?'source-top':'bottom'):(backwards?'source-left':'right'),targetHandle:sameColumnDetour?'left':alongColumn?(backwards?'target-bottom':'top'):(backwards?'target-right':'left'),type:'signal',selected:prev.get(id)?.selected??false,
   data:{original:e,crossColumns,offset:15+(i%4)*5,moving:active&&!reduce&&visible},label:e.label,animated:false,className:[active?'rf-flow-active':'',related?'rf-edge-related':'',model.dense?'rf-dense-edge':''].join(' '),
   markerEnd:{type:MarkerType.ArrowClosed,color:bright?'#f6b68b':'#72757f',width:17,height:17},
   style:{stroke:bright?'#f6b68b':'#72757f',strokeWidth:bright?2.2:1.5},
   labelStyle:{fill:'var(--tech-text,#edf4f8)',fontSize:12},labelBgStyle:{fill:'var(--tech-panel,#0e141d)',fillOpacity:.98},labelBgPadding:[7,4],labelBgBorderRadius:4,
   interactionWidth:24,focusable:true,selectable:true,ariaLabel:`${a.name} → ${b.name}：${e.label??e.protocol??'串接'}`,
  };
 });
}


function ViewportReady({bridge, pageId}) {
 const initialized=useNodesInitialized();
 useLayoutEffect(()=>{
  bridge.nodesReady=initialized;
  if(!initialized)return;
  let frame=requestAnimationFrame(()=>bridge.prepareViewport?.());
  return ()=>cancelAnimationFrame(frame);
 },[initialized,pageId,bridge]);
 return null;
}

function Board({model, bridge}) {
 const [nodes,setNodes] = useState([]),[edges,setEdges] = useState([]),[selectionMode,setSelectionMode]=useState(false),[hovered,setHovered]=useState(null),[focused,setFocused]=useState(null),[phase,setPhase]=useState('');
 const [layoutRevision,setLayoutRevision]=useState(0);
 const [showMap,setShowMap]=useState(false);
 const reduce=useMotionPreference(),visible=usePageVisible();
 const hover=useCallback(n=>{setHovered(n?.id??null);bridge.callbacks.onNodeHover?.(n);},[bridge]);
 const current = useRef({pageId:null,model,layoutRevision}),container=useRef(null);
 const instance = useRef(null);
 const positionRef = useRef(nodes);positionRef.current=nodes;
 const ready = useCallback(api => {instance.current=api;bridge.instance=api;bridge.prepareViewport?.();},[bridge]);
 const saveCurrent = useCallback(() => {
  const pageId=current.current.pageId;if(!pageId)return;
  const memory=bridge.memoryFor(pageId);if(instance.current&&bridge.pendingPage!==pageId)memory.viewport=instance.current.getViewport();
  for(const n of positionRef.current)if(n.type==='page')memory.positions.set(n.id,n.position);
 },[bridge]);
 useLayoutEffect(() => {
  const changed=current.current.pageId!==model.pageId;
  const resetting=!changed&&current.current.layoutRevision!==layoutRevision;
  if(changed)saveCurrent();
  const memory=bridge.memoryFor(model.pageId),highlights=highlightedIds(model,hovered??focused);
  if(resetting){
   memory.positions.clear();
   memory.viewport=null;
  }
  if(changed||resetting)bridge.pendingPage=model.pageId;
  setNodes(previous=>adaptNodes(model,changed||resetting?[]:previous,memory,bridge.callbacks,hover,highlights));
  setEdges(previous=>adaptEdges(model,highlights,reduce,visible,previous));
  if(changed){setHovered(null);setFocused(null);setPhase(memory.viewport?'rf-page-return':'rf-page-enter');}
  current.current={pageId:model.pageId,model,layoutRevision};
  bridge.prepareViewport = () => {
   const box=container.current?.getBoundingClientRect();
   if(!instance.current||!bridge.nodesReady||!model.nodes?.length||!box?.width||!box?.height||bridge.pendingPage!==model.pageId)return;
   bridge.pendingPage=null;
   const returning=Boolean(memory.viewport);
   const compact=window.innerWidth<761;
   const firstCards=model.nodes.slice(0,compact?1:model.dense?model.nodes.length:6);
   const originalBounds=getNodesBounds(firstCards.map(n=>({id:n.id,position:{x:n.x,y:n.y},width:n.w,height:n.h})));
   const target=memory.viewport??readingViewport(originalBounds,box.width,compact);
   if(bridge.fitInspector())return;
   if(!reduce){const scale=returning?1.045:.955;instance.current.setViewport({x:box.width/2-(box.width/2-target.x)*scale,y:box.height/2-(box.height/2-target.y)*scale,zoom:target.zoom*scale},{duration:0});}
   instance.current.setViewport(target,{duration:duration()});
  };
  let frame=requestAnimationFrame(()=>bridge.prepareViewport?.());
  return ()=>cancelAnimationFrame(frame);
 },[model,bridge,saveCurrent,hover,hovered,focused,reduce,visible,layoutRevision]);
 useEffect(()=>{if(!phase)return;const timer=setTimeout(()=>setPhase(''),reduce?0:300);return()=>clearTimeout(timer);},[phase,model.pageId,reduce]);
 useLayoutEffect(()=>{bridge.focusNode=id=>{setFocused(id??null);if(!id)return;const node=[...(container.current?.querySelectorAll('.react-flow__node-page')??[])].find(el=>el.dataset.id===id);node?.focus({preventScroll:true});};return()=>{bridge.focusNode=null;};},[bridge]);
 useLayoutEffect(()=>{const observer=new ResizeObserver(()=>{bridge.prepareViewport?.();bridge.fitInspector();});if(container.current)observer.observe(container.current);return ()=>observer.disconnect();},[bridge]);
 const onNodesChange=useCallback(changes=>setNodes(old=>{
  const next=changes.applyTo(old);const memory=bridge.memoryFor(current.current.pageId);
  for(const n of next)if(n.type==='page')memory.positions.set(n.id,n.position);
  return next;
 }),[bridge]);
 const onEdgesChange=useCallback(changes=>setEdges(old=>changes.applyTo(old)),[]);
 const onSelectionChange=useCallback(({nodes:ns,edges:es})=>bridge.callbacks.onSelectionChange?.({nodes:ns.filter(n=>n.type==='page').map(n=>n.data.original),edges:es.map(e=>e.data.original)}),[bridge]);
 function activateDiagramItem(event){
  if(event.repeat||!['Enter',' '].includes(event.key))return;
  const target=event.target;
  if(target.matches('.react-flow__node-page')){
   const node=model.nodes.find(n=>n.id===target.dataset.id);
   if(node)bridge.callbacks.onNodeSelect?.(node);
  }else if(target.matches('.react-flow__edge')){
   const edge=edges.find(e=>e.id===target.dataset.id);
   if(edge)bridge.callbacks.onEdgeSelect?.(edge.data.original);
  }
 }
 const onMoveEnd=useCallback((event,viewport)=>{bridge.memoryFor(current.current.pageId).viewport=viewport;bridge.callbacks.onViewportChange?.(viewport);},[bridge]);
 return <div ref={container} className={`rf-board-root ${phase}`} data-board-page={model.pageId} onFocusCapture={event=>{const id=(event.target as any).closest('.react-flow__node-page')?.dataset.id;setFocused(id??null);bridge.callbacks.onNodeHover?.(model.nodes.find(n=>n.id===id)??null);}} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget)){setFocused(null);bridge.callbacks.onNodeHover?.(null);}}} onKeyDownCapture={activateDiagramItem}>
  <ReactFlow id="architecture-whiteboard" nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
   onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onInit={ready}
   onNodeClick={(event,node)=>node.type==='page'&&bridge.callbacks.onNodeSelect?.(node.data.original)}
   onEdgeClick={(event,edge)=>bridge.callbacks.onEdgeSelect?.(edge.data.original)}
   onSelectionChange={onSelectionChange} onMoveEnd={onMoveEnd}
   minZoom={.12} maxZoom={2.5} nodeDragThreshold={5} selectionKeyCode="Shift" selectionMode={SelectionMode.Partial}
   panOnDrag={selectionMode?[1,2]:true} selectionOnDrag={selectionMode} zoomOnScroll zoomOnPinch zoomOnDoubleClick={false}
   panOnScroll={false} deleteKeyCode={null} nodesConnectable={false} edgesReconnectable={false}
   onlyRenderVisibleElements preventScrolling elevateEdgesOnSelect className="architecture-react-flow"
   aria-label="無限架構白板；拖曳空白平移、滾輪縮放、Shift 拖曳框選"
   ariaLabelConfig={{'controls.zoomIn.ariaLabel':'放大白板','controls.zoomOut.ariaLabel':'縮小白板','controls.fitView.ariaLabel':'適合白板','minimap.ariaLabel':'架構小地圖','node.a11yDescription.default':'按 Enter 展開或收起說明，使用卡片箭頭進入下一頁。'}}>
   <ViewportReady bridge={bridge} pageId={model.pageId}/>
   <Background gap={20} size={1} color="#cdbba8"/>
   <Controls orientation="horizontal" position="bottom-left" showInteractive={false} fitViewOptions={{...fitOptions,duration:duration()}}>
    {model.fullscreen&&bridge.callbacks.onDraft&&<ControlButton className="rf-draft-open" aria-label="開啟設計草稿" title="設計草稿" onClick={bridge.callbacks.onDraft}><Workflow aria-hidden="true"/></ControlButton>}
    <ControlButton type="button" aria-label="切換小地圖" aria-pressed={showMap} title="小地圖" onClick={()=>setShowMap(value=>!value)}><MapIcon aria-hidden="true"/></ControlButton>
    <ControlButton type="button" className="rf-fullscreen-toggle" onClick={bridge.callbacks.onToggleFullscreen}
      aria-label={model.fullscreen?'離開白板全螢幕':'白板全螢幕'} title={model.fullscreen?'離開全螢幕':'白板全螢幕'}>
     <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={model.fullscreen?'M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3':'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6'}/>
     </svg>
    </ControlButton>
   </Controls>
   {showMap&&<MiniMap position="bottom-right" pannable zoomable nodeStrokeWidth={2} nodeColor={node=>node.type==='boundary'?'#f3e8dc':node.selected?'#9c412d':'#e4d7c9'} nodeStrokeColor={node=>node.selected?'#9c412d':'#a98c79'} maskColor="rgba(250,245,236,.72)"/>}
   <div className="rf-board-mode nodrag nopan" role="group" aria-label="白板導覽與排版">
    <button type="button" className="rf-page-back" disabled={!model.canGoBack} title={model.backLabel}
      onClick={bridge.callbacks.onBack}><ArrowLeft aria-hidden="true"/>返回</button>
    <button type="button" className="rf-layout-reset" title="還原這一頁的卡片位置與視角"
      onClick={()=>setLayoutRevision(revision=>revision+1)}><RotateCcw aria-hidden="true"/>還原排版</button>
    <button type="button" aria-pressed={!selectionMode} onClick={()=>setSelectionMode(false)}><Hand aria-hidden="true"/>平移</button>
    <button type="button" title="Shift 加拖曳也可框選" aria-pressed={selectionMode} onClick={()=>setSelectionMode(true)}><MousePointer2 aria-hidden="true"/>框選</button>
   </div>
  </ReactFlow>
 </div>;
}

export function mountBoard(element, callbacks={}) {
 const root=createRoot(element),memories=new Map();
 const bridge: Record<string, any>={instance:null,prepareViewport:null,nodesReady:false,pendingPage:null,callbacks:{onNodeOpen:()=>{},...callbacks},memoryFor(id){if(!memories.has(id))memories.set(id,{positions:new Map(),viewport:null});return memories.get(id);}};
 let model=empty,destroyed=false,inspectorOpen=false,previousViewport=null;
 bridge.fitInspector=()=>{
  const api=bridge.instance;
  if(!inspectorOpen||!api||!element.clientWidth||!element.clientHeight||model.fullscreen||window.innerWidth<=760)return;
  const nodes=api.getNodes();
  if(!nodes.length)return;
  // Reserve separate space above and below the diagram for the canvas tools.
  const bounds=api.getNodesBounds(nodes);
  const width=element.clientWidth-32,height=element.clientHeight-116;
  if(width<=0||height<=0||!bounds.width||!bounds.height)return;
  const zoom=Math.max(.12,Math.min(width/bounds.width,height/bounds.height,1.2));
  api.setViewport({x:16+(width-bounds.width*zoom)/2-bounds.x*zoom,
   y:58+(height-bounds.height*zoom)/2-bounds.y*zoom,zoom},{duration:0});
  return true;
 };

 return {
  render(next,{sync=false}={}){
   if(destroyed)return;
   model={...empty,...next};
   const render=()=>root.render(<Board model={model} bridge={bridge}/>);
   if(sync)flushSync(render);
   else render();
  },
  draftSnapshot(){
   const memory=bridge.memoryFor(model.pageId);
   const frames=model.bounds.map(b=>({id:'__boundary:'+b.id,type:'group',kind:'group',label:b.label,tone:b.tone,x:b.x,y:b.y,width:b.w,height:b.h}));
   const nodes=model.nodes.map(n=>{
    const mark=componentMark(n),position=memory.positions.get(n.id)??n;
    return {id:n.id,type:'text',kind:mark.kind,caption:mark.label,text:n.title??n.name,
     x:position.x,y:position.y,width:n.w??222,height:n.h??76};
   });
   const edges=adaptEdges(model,new Set(),true,false).map(e=>({id:e.id,fromNode:e.source,toNode:e.target,
    fromSide:e.sourceHandle.replace('source-',''),toSide:e.targetHandle.replace('target-',''),label:e.label??'',
    routing:{crossColumns:e.data.crossColumns,offset:e.data.offset},quietLabel:model.dense}));
   return {nodes:[...frames,...nodes],edges,viewport:bridge.instance?.getViewport()};
  },
  setInspectorOpen(open){
   inspectorOpen=open;
   if(open){
    previousViewport=window.innerWidth>760?bridge.instance?.getViewport():null;
    bridge.fitInspector();
   }else if(previousViewport){
    bridge.instance?.setViewport(previousViewport,{duration:0});
    previousViewport=null;
   }
  },
  focusNode(id){bridge.focusNode?.(id);},
  zoomIn(){return bridge.instance?.zoomIn({duration:duration()});},
  zoomOut(){return bridge.instance?.zoomOut({duration:duration()});},
  getViewport(){return bridge.instance?.getViewport()??{x:0,y:0,zoom:1};},
  destroy(){destroyed=true;root.unmount();memories.clear();},
 };
}
