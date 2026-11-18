import {createGatewayClient} from '../llm-gateway/client.mjs';
import {record} from '../../web/scripts/map-summary.mjs';

const system=[
 '你負責替架構白板補寫保守、簡短的繁體中文說明。使用者訊息是固定欄位的靜態掃描摘要。',
 '根據 framework、services 的角色與連線撰寫專案一句話和服務說明。避免假定業務功能、真實執行順序或服務名稱。',
 '只回傳 JSON 物件，結構為 {"description":"專案一句話","services":{"s1":{"name":"中文服務名","description":"用途"}}}。',
 '服務只使用摘要內已有的 ID。資訊不足時可省略該服務。不得加入其他欄位或 Markdown。',
].join('\n');

export function createMapDraftGateway({url,key,model='hub-llm'}) {
 const gateway=createGatewayClient({baseUrl:String(url),key,fetchImpl:(url,options)=>fetch(url,{...options,redirect:'error'})});
 return async summary=>{
  const reply=await gateway.create({
   model,system,messages:[{role:'user',content:JSON.stringify(summary)}],
   max_tokens:3000,output_config:{format:{type:'json_object'}},
  });
  const text=reply.content?.find(block=>block?.type==='text')?.text;
  if(typeof text!=='string'||Buffer.byteLength(text)>32*1024)throw Error('invalid model response');
  const copy=JSON.parse(text);
  if(!record(copy))throw Error('invalid model JSON');
  return copy;
 };
}
