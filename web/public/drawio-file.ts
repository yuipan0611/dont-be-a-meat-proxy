import {siDiscord,siGithub} from 'simple-icons';
import {canvasColor,type Canvas,type CanvasNode,type CanvasEdge} from './canvas-file.ts';

// Values are plain-text XML attributes. Escape whitespace as well so mxCodec
// can recover multiline labels after XML attribute normalization.
function attribute(value){
 const escapes={'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;','\n':'&#10;','\r':'&#13;','\t':'&#9;'};
 return String(value).replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'\uFFFD')
  .replace(/[&"<>\n\r\t]/g,ch=>escapes[ch]);
}

const sides=new Map([['left',[0,.5]],['right',[1,.5]],['top',[.5,0]],['bottom',[.5,1]]]);
function anchor(prefix,side){
 const point=sides.get(side);
 return point?`${prefix}X=${point[0]};${prefix}Y=${point[1]};${prefix}Perimeter=1;`:'';
}

function iconStyle(content){
 // draw.io accepts percent-encoded inline SVG as a label shape's image.
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'+content+'</svg>';
 return 'shape=label;rounded=1;imageWidth=24;imageHeight=24;imageAlign=left;spacingLeft=34;align=left;image=data:image/svg+xml,'+encodeURIComponent(svg)+';';
}
const browser=iconStyle('<g fill="none" stroke="#3977ad" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20m-17-3h2"/></g>');
const discord=iconStyle('<path fill="#5865f2" d="'+siDiscord.path+'"/>');
const github=iconStyle('<path fill="#24292f" d="'+siGithub.path+'"/>');
const symbols=new Map([
 ['storage',['shape=cylinder3;boundedLbl=1;size=10;','#efe9fa','#8c74a8']],
 ['frontend',[browser,'#e8f1fb','#7399bc']],['discord',[discord,'#eef0ff','#878dc3']],['github',[github,'#eef0f3','#8b95a0']],
 ['note',['shape=note;size=15;align=left;verticalAlign=top;','#fff4cc','#b49a57']],
 ['queue',['shape=process;size=.09;','#e3f1ee','#73a49b']],
 ['messaging',['shape=process;size=.09;','#e3f1ee','#73a49b']],
]);
const frameColors=new Map([['core','#5b9390'],['ingress','#b58c5e'],['data','#9280ae'],['ops','#8293a1']]);
function vertexStyle(node){
 if(node.type==='group'){
  // Hub regions are independent frames, not parents of the enclosed shapes.
  const stroke=canvasColor(node.color)??frameColors.get(node.tone)??'#8293a1';
  return 'rounded=1;dashed=1;fillColor=none;container=0;align=left;verticalAlign=top;spacing=8;strokeColor='+stroke+';';
 }
 const [shape,fill,stroke]=symbols.get(node.kind)??['rounded=1;','#edf0f4','#83909f'];
 return shape+'spacing=5;fillColor='+fill+';strokeColor='+(canvasColor(node.color)??stroke)+';';
}

// draw.io 會原樣保留自訂的 style 鍵；用它們記住元件的 ID 與種類，從 draw.io 存回來時才能對回同一個元件。
function hubKeys(node){
 const keys=[['hubId',node.id],['hubType',node.type],['hubKind',node.kind],['hubCaption',node.caption],['hubTone',node.tone],['hubColor',node.color]];
 return keys.filter(([,v])=>v!==undefined&&v!==null).map(([k,v])=>k+'='+encodeURIComponent(v)+';').join('');
}

export function exportedDrawio(canvas:Canvas,pageName:string){
 // Generated IDs cannot collide with draw.io's reserved root and layer IDs.
 const ids=new Map(canvas.nodes.map((node,index)=>[node.id,'n'+index]));
 function vertex(node){
  const value=node.text??node.label??(node.file!==undefined?node.file+(node.subpath??''):node.url)??'';
  const style='html=0;whiteSpace=wrap;fontSize=14;fontColor=#242933;'+vertexStyle(node)+hubKeys(node);
  return `<mxCell id="${ids.get(node.id)}" value="${attribute(value)}" style="${attribute(style)}" vertex="1" parent="1"><mxGeometry x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" as="geometry"/></mxCell>`;
 }
 function edge(item,index){
  const source=ids.get(item.fromNode),target=ids.get(item.toNode);
  if(!source||!target)throw Error('連線缺少端點');
  const start=item.fromEnd==='arrow'?'block':'none',end=item.toEnd==='none'?'none':'block';
  const style='html=0;edgeStyle=orthogonalEdgeStyle;rounded=1;'+anchor('exit',item.fromSide)+anchor('entry',item.toSide)+
   `startArrow=${start};endArrow=${end};strokeColor=${canvasColor(item.color)??'#657281'};labelBackgroundColor=default;`+
   'hubId='+encodeURIComponent(item.id)+';'+(item.color!==undefined?'hubColor='+encodeURIComponent(item.color)+';':'');
  return `<mxCell id="e${index}" value="${attribute(item.label??'')}" style="${style}" edge="1" parent="1" source="${source}" target="${target}"><mxGeometry relative="1" as="geometry"/></mxCell>`;
 }
 const frames=canvas.nodes.filter(n=>n.type==='group'),parts=canvas.nodes.filter(n=>n.type!=='group');
 return ['<?xml version="1.0" encoding="UTF-8"?>','<mxfile compressed="false">',
  `<diagram id="hub-draft" name="${attribute(pageName)}"><mxGraphModel grid="1" gridSize="10" connect="1" arrows="1" page="0"><root>`,
  '<mxCell id="0"/><mxCell id="1" parent="0"/>',...frames.map(vertex),...canvas.edges.map(edge),...parts.map(vertex),
  '</root></mxGraphModel></diagram></mxfile>'].join('\n');
}

// ---- draw.io → 設計草稿 ----
const MAX_XML=5_000_000,MAX_CELLS=5000;
const typesWithField={text:'text',group:'label',file:'file',link:'url'};
function parseStyle(text){
 const style={};
 for(const part of String(text??'').split(';')){
  if(!part)continue;
  const i=part.indexOf('=');
  if(i<0)style[part]='1';else style[part.slice(0,i)]=part.slice(i+1);
 }
 return style;
}
function decoded(value){
 if(value===undefined)return undefined;
 try{return decodeURIComponent(value);}catch{return value;}
}
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
function htmlToText(html){
 return String(html).replace(/<br\s*\/?>/gi,'\n').replace(/<\/(div|p|li|h[1-6])>/gi,'\n').replace(/<[^>]*>/g,'')
  .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(m,code)=>{
   if(code[0]==='#'){const n=code[1].toLowerCase()==='x'?parseInt(code.slice(2),16):Number(code.slice(1));return Number.isFinite(n)&&n>0&&n<=0x10ffff?String.fromCodePoint(n):m;}
   return entities[code.toLowerCase()]??m;
  }).replace(/\n+$/,'');
}
function sideFor(x,y){
 for(const [side,[px,py]] of sides)if(Number(x)===px&&Number(y)===py)return side;
}
// The parts of an XML node this file reads: DOMParser output in the browser, @xmldom/xmldom in tests.
interface XmlNode {
 nodeType:number;nodeName:string;parentNode?:XmlNode|null;childNodes?:ArrayLike<XmlNode>;
 getAttribute(name:string):string|null;getElementsByTagName(name:string):ArrayLike<XmlNode>;
}
// DOMParser in the browser; tests pass @xmldom/xmldom's parser, which has the same parseFromString.
type XmlParser={parseFromString(text:string,type:'text/xml'):unknown};
function child(element:XmlNode,name:string):XmlNode|undefined{
 for(const node of Array.from(element.childNodes??[]))if(node.nodeType===1&&node.nodeName===name)return node;
}
function parse(parser,xml){
 let doc;
 try{doc=parser.parseFromString(xml,'text/xml');}catch{throw Error('這不是 draw.io 圖檔（XML 格式錯誤）');}
 if(!doc?.documentElement||doc.getElementsByTagName('parsererror').length)throw Error('這不是 draw.io 圖檔（XML 格式錯誤）');
 return doc;
}
async function inflate(text){
 const bytes=Uint8Array.from(atob(text.trim()),c=>c.charCodeAt(0));
 const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
 return decodeURIComponent(await new Response(stream).text());
}
async function graphModel(parser,xml):Promise<XmlNode>{
 const root=parse(parser,xml).documentElement;
 if(root.nodeName==='mxGraphModel')return root;
 if(root.nodeName!=='mxfile')throw Error('找不到 draw.io 圖面');
 const diagram=root.getElementsByTagName('diagram')[0];
 if(!diagram)throw Error('找不到 draw.io 圖面');
 const model=child(diagram,'mxGraphModel');
 if(model)return model;
 let inner;
 try{inner=await inflate(diagram.textContent??'');}catch{throw Error('draw.io 壓縮內容無法讀取');}
 if(inner.length>MAX_XML)throw Error('draw.io 圖檔太大（上限 5 MB）');
 const nested=parse(parser,inner).documentElement;
 if(nested.nodeName!=='mxGraphModel')throw Error('找不到 draw.io 圖面');
 return nested;
}

// 把 draw.io 存回來的 XML 轉成設計草稿的 nodes／edges。沒有兩端的線段無法放進草稿，計入 dropped。
export async function importedDrawio(xml:string,{knownNodes=[],kinds=[],parser=new DOMParser()}:{knownNodes?:CanvasNode[];kinds?:string[];parser?:XmlParser}={}){
 if(typeof xml!=='string')throw Error('draw.io 資料格式錯誤');
 if(xml.length>MAX_XML)throw Error('draw.io 圖檔太大（上限 5 MB）');
 const model=await graphModel(parser,xml);
 const elements=Array.from(model.getElementsByTagName('mxCell'));
 if(elements.length>MAX_CELLS)throw Error('draw.io 圖形數量太多（上限 '+MAX_CELLS+' 個）');
 const cells=new Map();
 for(const el of elements){
  const wrapper=['object','UserObject'].includes(el.parentNode?.nodeName)?el.parentNode:null;
  const id=(wrapper??el).getAttribute('id');
  if(!id)continue;
  const geo=child(el,'mxGeometry');
  cells.set(id,{id,style:parseStyle(el.getAttribute('style')),value:wrapper?wrapper.getAttribute('label')??'':el.getAttribute('value')??'',
   vertex:el.getAttribute('vertex')==='1',edge:el.getAttribute('edge')==='1',parent:el.getAttribute('parent'),
   source:el.getAttribute('source'),target:el.getAttribute('target'),
   geo:geo?{x:Number(geo.getAttribute('x')??0)||0,y:Number(geo.getAttribute('y')??0)||0,width:Number(geo.getAttribute('width')),height:Number(geo.getAttribute('height'))}:null});
 }
 const absolute=new Map();
 function origin(cell,depth=0){
  if(!cell?.vertex||!cell.geo||depth>50)return {x:0,y:0};
  if(absolute.has(cell.id))return absolute.get(cell.id);
  const base=origin(cells.get(cell.parent),depth+1),point={x:base.x+cell.geo.x,y:base.y+cell.geo.y};
  absolute.set(cell.id,point);return point;
 }
 const old=new Map(knownNodes.map(n=>[n.id,n])),nodeIdOf=new Map(),nodes=[];
 const label=cell=>cell.style.html==='1'?htmlToText(cell.value):cell.value;
 for(const cell of cells.values()){
  if(!cell.vertex||!cell.geo)continue;
  const s=cell.style,hubType=decoded(s.hubType),hubKind=decoded(s.hubKind);
  const id=s.hubId!==undefined?decoded(s.hubId):'d-'+cell.id;
  const type=Object.hasOwn(typesWithField,hubType)?hubType:
   (s.swimlane||s.container==='1'||(s.dashed==='1'&&s.fillColor==='none'))?'group':'text';
  const kind=type!=='text'?type:kinds.includes(hubKind)&&!['file','link','group'].includes(hubKind)?hubKind:
   (s.text||s.shape==='note'||s.note)?'note':'server';
  const {x,y}=origin(cell),previous:Partial<CanvasNode>=old.get(id)?.type===type?old.get(id):{};
  const node:CanvasNode={id,type,kind,x,y,width:cell.geo.width>0?cell.geo.width:120,height:cell.geo.height>0?cell.geo.height:60,[typesWithField[type]]:label(cell)};
  const caption=s.hubCaption!==undefined?decoded(s.hubCaption):previous.caption;
  const tone=s.hubTone!==undefined?decoded(s.hubTone):previous.tone;
  const color=s.hubColor!==undefined?decoded(s.hubColor):previous.color;
  if(typeof caption==='string')node.caption=caption;
  if(typeof tone==='string')node.tone=tone;
  if(canvasColor(color))node.color=color;
  nodeIdOf.set(cell.id,id);nodes.push(node);
 }
 let dropped=0;
 const edges=[];
 for(const cell of cells.values()){
  if(!cell.edge)continue;
  const fromNode=nodeIdOf.get(cell.source),toNode=nodeIdOf.get(cell.target);
  if(!fromNode||!toNode){dropped++;continue;}
  const s=cell.style,edge:CanvasEdge={id:s.hubId!==undefined?decoded(s.hubId):'d-'+cell.id,fromNode,toNode,label:label(cell)};
  const fromSide=sideFor(s.exitX,s.exitY),toSide=sideFor(s.entryX,s.entryY);
  if(fromSide)edge.fromSide=fromSide;
  if(toSide)edge.toSide=toSide;
  if(s.startArrow&&s.startArrow!=='none')edge.fromEnd='arrow';
  if(s.endArrow==='none')edge.toEnd='none';
  const color=decoded(s.hubColor);
  if(canvasColor(color))edge.color=color;
  edges.push(edge);
 }
 // 分區排在最前面，畫面上才不會蓋住其他元件。
 nodes.sort((a,b)=>(a.type==='group'?0:1)-(b.type==='group'?0:1));
 return {nodes,edges,dropped};
}

// 草稿內容的指紋（不含視角）。用來判斷「上次從 draw.io 存回來的原始圖檔」是否仍對應目前草稿。
export function drawioSignature(canvas:Canvas){
 const pick=(item,keys)=>keys.map(k=>item[k]??null);
 const text=JSON.stringify([
  canvas.nodes.map(n=>pick(n,['id','type','kind','text','label','file','url','caption','tone','color','x','y','width','height'])),
  canvas.edges.map(e=>pick(e,['id','fromNode','toNode','fromSide','toSide','fromEnd','toEnd','label','color'])),
 ]);
 let hash=0x811c9dc5;
 for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,0x01000193)>>>0;}
 return hash.toString(16).padStart(8,'0')+':'+text.length;
}
