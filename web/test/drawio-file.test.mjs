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
