import type {Canvas} from './canvas-file.ts';

interface DraftRecord {version:number;revision:number;canvas:Canvas}

// Each read/write comparison runs inside one IndexedDB transaction.
export async function loadDraft(key:string, seed:()=>Canvas) {
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open('hub-design-drafts',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('pages');
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 function transaction(update:(old:DraftRecord|undefined)=>DraftRecord){
  return new Promise<DraftRecord>((resolve,reject)=>{
   const tx=db.transaction('pages','readwrite'),store=tx.objectStore('pages');
   let record,error;
   const request=store.get(key);
   request.onsuccess=()=>{
    try{
     record=update(request.result);
     if(record!==request.result)store.put(record,key);
    }catch(e){error=e;tx.abort();}
   };
   tx.oncomplete=()=>resolve(record);
   tx.onabort=()=>reject(error??tx.error);
  });
 }
 let record;
 try{
  record=await transaction(old=>old??{version:1,revision:0,canvas:seed()});
  if(record.version!==1||!Array.isArray(record.canvas?.nodes)||!Array.isArray(record.canvas?.edges))throw Error('草稿格式無法讀取');
 }catch(e){db.close();throw e;}
 let revision=record.revision;
 return {
  canvas:record.canvas,
  save(canvas:Canvas){
   return transaction(old=>{
     if(old?.revision!==revision)throw Error('其他分頁已修改這份草稿，請匯出目前的版本後重新開啟');
     return {version:1,revision:revision+1,canvas};
   }).then(saved=>{revision=saved.revision;});
  },
  close(){db.close();},
 };
}
