// React Flow owns canvas interactions. This index models relationships between pages.
export function createPageIndex(map) {
 const board=map.board??{},servicePage=board.servicePage,flows=map.flows??[];
 const pages=new Map();
 const add=p=>{if(pages.has(p.id))throw Error(`duplicate architecture page: ${p.id}`);pages.set(p.id,{...p,children:[]});};
 add({id:'home',name:board.name??map.project??'專案總覽',kind:'overview',parent:null,level:0,description:map.description});
 if(servicePage)add({id:servicePage.id,name:servicePage.name,kind:'services',parent:'home',level:1,description:servicePage.description});
 for(const s of map.atlas.services){
  const parent=servicePage&&!servicePage.direct.includes(s.id)?servicePage.id:'home';
  add({id:`service:${s.id}`,name:s.name,kind:'service',parent,serviceId:s.id,level:3,detail:s,description:s.description});
 }
 const addCode=(sourceId,parent,m,s)=>add({
  id:`code:${sourceId}`,name:'原始碼',kind:'code',parent,serviceId:m.serviceId,moduleId:m.id,
  symbolId:sourceId,level:4,detail:s,description:`${s.path}:${s.startLine}–${s.endLine}`,
 });
 for(const m of map.atlas.modules){
  add({id:m.id,name:m.name,kind:'module',parent:`service:${m.serviceId}`,serviceId:m.serviceId,moduleId:m.id,level:4,detail:m,description:m.description});
  for(const symbolId of m.symbolIds){
   const s=map.symbols[symbolId];if(!s)throw Error(`missing page symbol ${symbolId}`);
   const id=`fn:${symbolId}`;
   add({id,name:s.title??s.name,kind:'function',parent:m.id,serviceId:m.serviceId,moduleId:m.id,symbolId,level:4,detail:s,description:s.description});
   addCode(symbolId,id,m,s);
  }
  if(m.sourceId){
   const s=map.sources?.[m.sourceId];if(!s)throw Error(`missing file source ${m.sourceId}`);
   addCode(m.sourceId,m.id,m,s);
  }
 }
 for(const c of board.contextNodes??[]){
  if(!c.pageId||c.pageId===`context:${c.id}`)add({id:`context:${c.id}`,name:c.name,kind:'context',parent:'home',contextId:c.id,level:0,detail:c,description:c.description});
 }
 if(flows.length){
  add({id:'flows',name:'流程教學',kind:'flows',parent:'home',level:2,description:board.flowDescription??'跟著步驟閱讀專案來源。'});
  for(const f of flows)add({id:`flow:${f.id}`,name:f.name,kind:'flow',parent:'flows',flowId:f.id,level:2,description:'編號箭頭表示教學步驟，不代表即時流量。'});
 }
 for(const p of pages.values()){
  if(!p.parent)continue;
  const parent=pages.get(p.parent);if(!parent)throw Error(`missing architecture parent ${p.parent}`);
  parent.children.push(p.id);
 }
 return pages;
}
export function pageAncestors(pages,id){const chain=[],seen=new Set();let page=pages.get(id);while(page){if(seen.has(page.id))throw Error('cyclic architecture page tree');seen.add(page.id);chain.unshift(page);page=pages.get(page.parent);}return chain;}
export function pageHash(id) {
 return '#'+new URLSearchParams({page:id});
}

export function workReportSourceLinks(symbolIds) {
 if (!Array.isArray(symbolIds)) return [];
 return [...new Set(symbolIds)].map(symbolId => {
  const pageId = 'code:' + symbolId;
  return { symbolId, pageId, href: '/architecture' + pageHash(pageId) };
 });
}

export function searchPages(pages,query,limit=60) {
 const q=query.trim().toLowerCase();
 if(!q)return [];
 const index=[...pages.values()].filter(p=>p.kind!=='code');
 const fields=p=>[p.name,p.description,p.detail?.path,p.detail?.name,p.flowId]
  .filter(Boolean).map(value=>value.toLowerCase());
 const matches=index.filter(p=>fields(p).some(value=>value.includes(q)));
 if(matches.length)return matches.slice(0,limit);
 const terms=q.replace(/([\p{Script=Han}])[到給與和](?=\s|[\p{Script=Han}])/gu,'$1 ')
  .split(/[\s、，,]+/u).filter(Boolean);
 if(terms.length<2)return [];
 const titleMatches=[],otherMatches=[];
 for(const page of index){
  const values=fields(page), title=page.name?.toLowerCase()??'';
  if(terms.every(term=>title.includes(term)))titleMatches.push(page);
  else if(terms.every(term=>values.some(value=>value.includes(term))))otherMatches.push(page);
 }
 return titleMatches.concat(otherMatches).slice(0,limit);
}
export function cardPageId(node){if(node.pageId)return node.pageId;if(node.symbolId)return `fn:${node.symbolId}`;if(node.symbolIds)return node.id;return `service:${node.serviceId??node.id}`;}
