import test from 'node:test';
import assert from 'node:assert/strict';
import {exportedDrawio} from '../public/drawio-file.js';

test('draw.io keeps editable labels and separates user IDs from native layer IDs',()=>{
 const pos={x:-21.5,y:13,width:200,height:80};
 const canvas={nodes:[
  {id:'0',type:'text',kind:'storage',text:'Redis <A&B>\n第 "二" 行',...pos},
  {id:'e0',type:'link',url:'https://example.com',...pos},
 ],edges:[{id:'1',fromNode:'0',toNode:'e0',fromSide:'bottom',toSide:'top',fromEnd:'arrow',toEnd:'none',label:'讀 & 寫'}]};
 const xml=exportedDrawio(canvas,'主機 & 資料');
 assert.match(xml,/name="主機 &amp; 資料"/);
 assert.match(xml,/value="Redis &lt;A&amp;B&gt;&#10;第 &quot;二&quot; 行"/);
 assert.match(xml,/shape=cylinder3/);
 assert.match(xml,/x="-21.5" y="13" width="200" height="80"/);
 assert.match(xml,/value="讀 &amp; 寫"[^>]*exitX=0\.5;exitY=1;[^>]*entryX=0\.5;entryY=0;[^>]*startArrow=block;endArrow=none;[^>]*edge="1" parent="1" source="n0" target="n1"><mxGeometry relative="1"/);
 assert.doesNotMatch(xml,/&#0;|\u0000/);
});

// ---- L-13：draw.io → 設計草稿（匯入、來回轉換）----
import {DOMParser as XmlParser} from '@xmldom/xmldom';
import {deflateRawSync} from 'node:zlib';
import {importedDrawio,drawioSignature} from '../public/drawio-file.js';
const parser=new XmlParser();
const kinds=['server','frontend','storage','queue','messaging','security','workstation','discord','github','timer','source','file','link','note','group'];
const sample={nodes:[
 {id:'g1',type:'group',kind:'group',label:'雲端',tone:'core',x:0,y:0,width:400,height:300},
 {id:'a',type:'text',kind:'storage',caption:'資料庫',text:'Postgres\n主庫',x:20,y:40,width:200,height:76},
 {id:'b',type:'text',kind:'note',text:'記得備份',x:260,y:40,width:210,height:104},
 {id:'f',type:'file',kind:'file',file:'web/src/server.mjs',x:20,y:180,width:210,height:76},
 {id:'l',type:'link',kind:'link',url:'https://example.com/a?b=1&c=2',x:260,y:180,width:210,height:76},
],edges:[
 {id:'e1',fromNode:'a',toNode:'b',fromSide:'right',toSide:'left',label:'寫入 & 讀取'},
 {id:'e2',fromNode:'f',toNode:'l',fromSide:'bottom',toSide:'top',fromEnd:'arrow',toEnd:'none',label:''},
]};

test('draw.io round trip keeps ids, kinds, text, geometry and connections',async()=>{
 const back=await importedDrawio(exportedDrawio(sample,'頁'),{knownNodes:sample.nodes,kinds,parser});
 assert.equal(back.dropped,0);
 const byId=new Map(back.nodes.map(n=>[n.id,n]));
 assert.deepEqual([...byId.keys()].sort(),['a','b','f','g1','l']);
 assert.equal(byId.get('g1').type,'group');assert.equal(byId.get('g1').label,'雲端');assert.equal(byId.get('g1').tone,'core');
 assert.equal(byId.get('a').kind,'storage');assert.equal(byId.get('a').text,'Postgres\n主庫');assert.equal(byId.get('a').caption,'資料庫');
 assert.equal(byId.get('b').kind,'note');
 assert.equal(byId.get('f').type,'file');assert.equal(byId.get('f').file,'web/src/server.mjs');
 assert.equal(byId.get('l').type,'link');assert.equal(byId.get('l').url,'https://example.com/a?b=1&c=2');
 for(const n of sample.nodes)for(const k of ['x','y','width','height'])assert.equal(byId.get(n.id)[k],n[k],n.id+' '+k);
 const e1=back.edges.find(e=>e.id==='e1'),e2=back.edges.find(e=>e.id==='e2');
 assert.deepEqual([e1.fromNode,e1.toNode,e1.fromSide,e1.toSide,e1.label],['a','b','right','left','寫入 & 讀取']);
 assert.equal(e1.fromEnd,undefined);assert.equal(e1.toEnd,undefined);
 assert.deepEqual([e2.fromSide,e2.toSide,e2.fromEnd,e2.toEnd],['bottom','top','arrow','none']);
});

test('shapes drawn in draw.io become draft components with plain-text labels',async()=>{
 const xml=`<mxfile><diagram name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
  <mxCell id="r" value="&lt;b&gt;API&lt;/b&gt;&lt;br&gt;閘道 &amp;amp; 驗證" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="10" y="20" width="120" height="60" as="geometry"/></mxCell>
  <mxCell id="t" value="一段說明" style="text;html=1;" vertex="1" parent="1"><mxGeometry x="200" y="20" width="80" height="30" as="geometry"/></mxCell>
  <mxCell id="s" value="前端區" style="swimlane;" vertex="1" parent="1"><mxGeometry x="0" y="200" width="300" height="200" as="geometry"/></mxCell>
  <mxCell id="in" value="Web" style="rounded=1;" vertex="1" parent="s"><mxGeometry x="30" y="40" width="100" height="50" as="geometry"/></mxCell>
  <mxCell id="c" value="呼叫" style="endArrow=classic;" edge="1" parent="1" source="r" target="in"><mxGeometry relative="1" as="geometry"/></mxCell>
  <mxCell id="loose" style="endArrow=classic;" edge="1" parent="1" source="r"><mxGeometry relative="1" as="geometry"><mxPoint x="1" y="2" as="targetPoint"/></mxGeometry></mxCell>
 </root></mxGraphModel></diagram></mxfile>`;
 const out=await importedDrawio(xml,{kinds,parser});
 const byId=new Map(out.nodes.map(n=>[n.id,n]));
 assert.equal(byId.get('d-r').kind,'server');assert.equal(byId.get('d-r').text,'API\n閘道 & 驗證');
 assert.equal(byId.get('d-t').kind,'note');assert.equal(byId.get('d-t').text,'一段說明');
 assert.equal(byId.get('d-s').type,'group');assert.equal(byId.get('d-s').label,'前端區');
 // 容器內的子元件要換算成畫布上的絕對座標
 assert.deepEqual([byId.get('d-in').x,byId.get('d-in').y],[30,240]);
 assert.equal(out.edges.length,1);assert.equal(out.edges[0].fromNode,'d-r');assert.equal(out.edges[0].toNode,'d-in');
 assert.equal(out.dropped,1);
 // 分區要排在最前面，元件才不會被分區蓋住
 assert.equal(out.nodes[0].type,'group');
});

test('compressed draw.io diagrams are decoded',async()=>{
 const model='<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="x" value="壓縮" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="1" y="2" width="3" height="4" as="geometry"/></mxCell></root></mxGraphModel>';
 const packed=deflateRawSync(Buffer.from(encodeURIComponent(model))).toString('base64');
 const out=await importedDrawio(`<mxfile><diagram name="p">${packed}</diagram></mxfile>`,{kinds,parser});
 assert.equal(out.nodes[0].text,'壓縮');
});

test('invalid or oversized draw.io data is rejected with a readable message',async()=>{
 await assert.rejects(importedDrawio('不是 XML',{kinds,parser}),/draw\.io/);
 await assert.rejects(importedDrawio('x'.repeat(5_000_001),{kinds,parser}),/太大/);
});

test('draw.io signature changes when the draft content changes',()=>{
 const s1=drawioSignature(sample);
 assert.equal(s1,drawioSignature(structuredClone(sample)));
 assert.notEqual(s1,drawioSignature({...sample,nodes:sample.nodes.map(n=>n.id==='a'?{...n,x:n.x+1}:n)}));
 assert.equal(s1,drawioSignature({...sample,viewport:{x:9,y:9,zoom:2}}));
});
