import test from 'node:test';
import assert from 'node:assert/strict';
import {importedCanvas,exportedCanvas} from '../public/canvas-file.ts';

const geometry={x:-80,y:50,width:200,height:80};
const note={id:'memo',type:'text',text:'Redis',...geometry};
const group={id:'grp',type:'group',...geometry};
const edge={id:'line',fromNode:'memo',toNode:'grp',fromEnd:'arrow',toEnd:'none',label:'讀取'};
const read=(nodes,edges=[])=>importedCanvas(JSON.stringify({nodes,edges}),[],['storage','note']);

test('Hub and legacy JSON Canvas retain geometry, labels, and available component metadata',()=>{
 const legacy=JSON.stringify({nodes:[note,group],edges:[edge]});
 assert.equal(importedCanvas(legacy).nodes[0].kind,'note');
 const draft=importedCanvas(legacy,[{...note,kind:'storage',caption:'資料庫'}],['storage']);
 assert.equal(draft.nodes[0].kind,'storage');
 draft.edges[0].routing={offset:15,crossColumns:true};
 assert.deepEqual(read(exportedCanvas(draft).nodes,exportedCanvas(draft).edges),draft);
});
test('Obsidian file, link and group references survive re-export',()=>{
 const nodes=[{id:'f',type:'file',file:'notes/System.md',subpath:'#API',color:'3',...geometry},
  {id:'u',type:'link',url:'https://example.com',...geometry},{...group,background:'assets/map.png',backgroundStyle:'cover'}];
 const result=exportedCanvas(read(nodes,[{...edge,fromNode:'u',toNode:'f'}]));
 assert.deepEqual(result.nodes.map(({hub,...node})=>node),nodes);
});
test('rejects malformed input, duplicate IDs and broken references before modifying the draft',()=>{
 for(const data of ['{','[]','{"nodes":null}','{"hello":"world"}'])assert.throws(()=>importedCanvas(data));
 for(const invalid of [[note,note],[{...note,x:null}],[{...note,width:0}],[{...note,text:3}]])assert.throws(()=>read(invalid));
 assert.throws(()=>read([note],[edge]));
 assert.deepEqual(importedCanvas('{"nodes":[]}'),{nodes:[],edges:[]});
});
