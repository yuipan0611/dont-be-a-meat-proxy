// JSON Canvas 1.0 uses text nodes for both architecture components and notes.
// Hub-specific display hints are optional, so other editors can use the same file.

// A design draft as the editor keeps it (draft-store saves it as is). In a .canvas file the
// Hub-only fields (kind, caption, tone, routing, quietLabel) move under each item's hub key.
export interface CanvasNode {
 id:string;type:string;kind?:string;x:number;y:number;width:number;height:number;
 text?:string;label?:string;file?:string;subpath?:string;url?:string;background?:string;backgroundStyle?:string;
 color?:string;caption?:string;tone?:string;
}
export interface CanvasEdge {
 id:string;fromNode:string;toNode:string;fromSide?:string;toSide?:string;fromEnd?:string;toEnd?:string;
 label?:string;color?:string;quietLabel?:boolean;routing?:{crossColumns:boolean;offset:number};
}
export interface Canvas {
 nodes:CanvasNode[];edges:CanvasEdge[];viewport?:{x:number;y:number;zoom:number};
 // The last XML draw.io saved, kept while the draft still matches it (sig = drawioSignature).
 drawio?:{xml:string;sig:string};
}
const nodeTypes=new Set(['text','group','file','link']);
const sides=new Set(['top','right','bottom','left']);
const ends=new Set(['none','arrow']);
const backgrounds=new Set(['cover','ratio','repeat']);
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const presetColors=['','#df827e','#dc9c65','#d3bd72','#82bb93','#76b9c9','#b09ad8'];
export function canvasColor(color){
 if(typeof color!=='string')return undefined;
 if(/^[1-6]$/.test(color))return presetColors[Number(color)];
 if(/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color))return color;
}
function fields(source:Record<string,any>,keys:string[]):Record<string,any>{
 return Object.fromEntries(keys.filter(k=>source[k]!==undefined).map(k=>[k,source[k]]));
}
const nodeFields=['id','type','x','y','width','height','color'];
const contentFields={text:['text'],group:['label','background','backgroundStyle'],file:['file','subpath'],link:['url']};
const edgeFields=['id','fromNode','toNode','fromSide','toSide','fromEnd','toEnd','label','color'];

export function exportedCanvas(canvas:Canvas){
 const nodes=canvas.nodes.map(item=>{
  const node=fields(item,[...nodeFields,...contentFields[item.type]]);
  for(const k of ['x','y','width','height'])node[k]=Math.round(node[k]);
  node.hub=fields(item,['kind','caption','tone']);
  return node;
 });
 const edges=canvas.edges.map(item=>{
  const edge:Record<string,any>={...fields(item,edgeFields),toEnd:item.toEnd??'arrow'};
  if(item.routing||item.quietLabel)edge.hub=fields(item,['routing','quietLabel']);
  return edge;
 });
 return {nodes,edges};
}
export function importedCanvas(text:string,knownNodes:CanvasNode[]=[],knownKinds:string[]=[]){
 let raw;
 try{raw=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw Error('檔案不是有效的 JSON。');}
 if(!record(raw)||(!('nodes' in raw)&&!('edges' in raw)&&Object.keys(raw).length))throw Error('找不到 JSON Canvas 的節點或連線。');
 for(const key of ['nodes','edges']){
  if(key in raw&&!Array.isArray(raw[key]))throw Error(key+' 必須是陣列。');
 }
 const ids=new Set(),original=new Map(knownNodes.map(n=>[n.id,n]));
 function checkId(item,where){
  if(!record(item)||typeof item.id!=='string'||!item.id||ids.has(item.id))throw Error(where+' 的 ID 遺漏或重複。');
  ids.add(item.id);
 }
 function checkColor(item,where){
  if(item.color!==undefined&&!canvasColor(item.color))throw Error(where+' 的顏色格式無效。');
 }
 const nodes=(raw.nodes??[]).map((item,index)=>{
  const where='第 '+(index+1)+' 個節點';
  checkId(item,where);
  if(!nodeTypes.has(item.type))throw Error(where+' 的種類無法辨識。');
  for(const k of ['x','y','width','height']){
   if(!Number.isSafeInteger(item[k])||(['width','height'].includes(k)&&item[k]<=0))throw Error(where+' 的位置或尺寸無效。');
  }
  checkColor(item,where);
  const node=fields(item,[...nodeFields,...contentFields[item.type]]);
  for(const k of contentFields[item.type]){
   if(node[k]!==undefined&&typeof node[k]!=='string')throw Error(where+' 的 '+k+' 必須是文字。');
  }
  const required={text:'text',file:'file',link:'url'}[item.type];
  if(required&&typeof node[required]!=='string')throw Error(where+' 缺少 '+required+'。');
  if(node.backgroundStyle!==undefined&&!backgrounds.has(node.backgroundStyle))throw Error(where+' 的背景樣式無效。');
  const old=original.get(item.id);
  const hint=record(item.hub)?item.hub:old?.type===node.type?old:{};
  node.kind=node.type==='text'?(knownKinds.includes(hint.kind)&&!['file','link','group'].includes(hint.kind)?hint.kind:'note'):node.type;
  if(typeof hint.caption==='string')node.caption=hint.caption;
  if(typeof hint.tone==='string')node.tone=hint.tone;
  return node;
 });
 const nodeIds=new Set(nodes.map(n=>n.id));
 const edges=(raw.edges??[]).map((item,index)=>{
  const where='第 '+(index+1)+' 條連線';
  checkId(item,where);
  if(!nodeIds.has(item.fromNode)||!nodeIds.has(item.toNode))throw Error(where+' 指向不存在的節點。');
  for(const key of ['fromSide','toSide'])if(item[key]!==undefined&&!sides.has(item[key]))throw Error(where+' 的連接位置無效。');
  for(const key of ['fromEnd','toEnd'])if(item[key]!==undefined&&!ends.has(item[key]))throw Error(where+' 的箭頭方向無效。');
  if(item.label!==undefined&&typeof item.label!=='string')throw Error(where+' 的標籤必須是文字。');
  checkColor(item,where);
  const edge=fields(item,edgeFields);
  if(item.hub?.quietLabel===true)edge.quietLabel=true;
  const route=item.hub?.routing;
  if(record(route)&&typeof route.crossColumns==='boolean'&&Number.isFinite(route.offset)){
   edge.routing=fields(route,['crossColumns','offset']);
  }
  return edge;
 });
 return {nodes,edges};
}
