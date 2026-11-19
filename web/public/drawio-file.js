import {siDiscord,siGithub} from 'simple-icons';
import {canvasColor} from './canvas-file.js';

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

export function exportedDrawio(canvas,pageName){
 // Generated IDs cannot collide with draw.io's reserved root and layer IDs.
 const ids=new Map(canvas.nodes.map((node,index)=>[node.id,'n'+index]));
 function vertex(node){
  const value=node.text??node.label??(node.file!==undefined?node.file+(node.subpath??''):node.url)??'';
  const style='html=0;whiteSpace=wrap;fontSize=14;fontColor=#242933;'+vertexStyle(node);
  return `<mxCell id="${ids.get(node.id)}" value="${attribute(value)}" style="${attribute(style)}" vertex="1" parent="1"><mxGeometry x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" as="geometry"/></mxCell>`;
 }
 function edge(item,index){
  const source=ids.get(item.fromNode),target=ids.get(item.toNode);
  if(!source||!target)throw Error('連線缺少端點');
  const start=item.fromEnd==='arrow'?'block':'none',end=item.toEnd==='none'?'none':'block';
  const style='html=0;edgeStyle=orthogonalEdgeStyle;rounded=1;'+anchor('exit',item.fromSide)+anchor('entry',item.toSide)+
   `startArrow=${start};endArrow=${end};strokeColor=${canvasColor(item.color)??'#657281'};labelBackgroundColor=default;`;
  return `<mxCell id="e${index}" value="${attribute(item.label??'')}" style="${style}" edge="1" parent="1" source="${source}" target="${target}"><mxGeometry relative="1" as="geometry"/></mxCell>`;
 }
 const frames=canvas.nodes.filter(n=>n.type==='group'),parts=canvas.nodes.filter(n=>n.type!=='group');
 return ['<?xml version="1.0" encoding="UTF-8"?>','<mxfile compressed="false">',
  `<diagram id="hub-draft" name="${attribute(pageName)}"><mxGraphModel grid="1" gridSize="10" connect="1" arrows="1" page="0"><root>`,
  '<mxCell id="0"/><mxCell id="1" parent="0"/>',...frames.map(vertex),...canvas.edges.map(edge),...parts.map(vertex),
  '</root></mxGraphModel></diagram></mxfile>'].join('\n');
}
