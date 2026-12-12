// Run via Playwright CLI run-code; begin with the local demo on 127.0.0.1:8083.
// Playwright scenario kept as evidence. It was run as a JS function through the Playwright CLI run-code;
// to run it again, strip the types (node:module stripTypeScriptTypes), drop the import and `export default`, and pass the function to run-code,
// or import it from a Playwright script and call it with a page.
import type { Page } from 'playwright';
export default async (page: Page) => {
 const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 const out={viewports:[],layers:[],flows:[],sources:[],errors};
 await page.setViewportSize({width:1600,height:1100});
 await page.goto('http://127.0.0.1:8083/');
 await page.getByRole('heading',{name:'系統全貌',exact:true}).waitFor();
 for(const device of ['desktop','mobile']){
  await page.setViewportSize(device==='desktop'?{width:1600,height:1100}:{width:390,height:844});
  for(let level=0;level<5;level++){
   await page.locator(`[data-level="${level}"]`).click();
   if(level===1)await page.locator('[data-node="validator"]').click();
   if(level===2){await page.getByRole('button',{name:'3 驗證身分與組別',exact:true}).click();}
   if(level===3){await page.locator('[data-node="module:client/mail-client.mjs"]').click();}
   if(level===4)await page.locator('.source-reader .code-line').first().waitFor();
   const size=await page.evaluate(()=>({w:innerWidth,sw:document.documentElement.scrollWidth,cards:document.querySelectorAll('[data-node]').length,title:document.querySelector('.explorer-toolbar h2').textContent}));
   assert(size.sw<=size.w,`${device} L${level} overflow ${JSON.stringify(size)}`);
   assert(size.cards>0,`${device} L${level} empty`);
   await page.evaluate(()=>scrollTo(0,0));
   await page.screenshot({path:`docs/ui/atlas-${device}-L${level}.png`,fullPage:true});
   out.layers.push({device,level,...size});
  }
  out.viewports.push(device);
 }
 await page.setViewportSize({width:1600,height:1100});
 await page.locator('[data-level="2"]').click();
 await page.getByRole('button',{name:'播放流程',exact:true}).click();
 assert(await page.getByRole('button',{name:'暫停',exact:true}).count()===1,'player did not start');
 assert(await page.locator('animateMotion').count()===1,'edge animation missing');
 await page.getByRole('button',{name:'暫停',exact:true}).click();
 assert(await page.locator('animateMotion').count()===0,'pause did not stop animation');
 await page.getByRole('button',{name:'4 Mail 保存原文',exact:true}).click();
 assert((await page.locator('.player-caption').textContent()).includes('send_message'),'step explanation missing');
 await page.screenshot({path:'docs/ui/atlas-desktop-flow.png',fullPage:true});
 for(const f of ['handoff','confirm','memory']){
  await page.getByRole('combobox',{name:'選擇教學流程',exact:true}).selectOption(f);
  await page.getByRole('button',{name:'播放流程',exact:true}).click();
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  out.flows.push(f);
 }
 await page.locator('.connection-row').first().click();
 assert((await page.locator('#architecture-inspector').textContent()).includes('誰送給誰'),'edge details missing');
 await page.locator('[data-level="0"]').click();
 await page.locator('[data-node="vps"]').dblclick();
 assert((await page.locator('.explorer-toolbar h2').textContent())==='VPS 服務','context drilldown failed');
 await page.locator('[data-node="validator"]').dblclick();
 assert((await page.locator('.explorer-toolbar h2').textContent())==='程式模組','service drilldown failed');
 for(const name of ['sendItem','PsqlDb.export','validator.ServeHTTP','createPgStore']){
  await page.getByRole('searchbox',{name:'搜尋架構'}).fill(name);
  const hit=page.locator('.search-result').filter({hasText:'函式'}).first();
  await hit.click();
  await page.locator('.source-reader .code-line').first().waitFor();
  const text=await page.locator('.source-reader').textContent();
  assert(text.includes(name)||text.includes(name.split('.').pop()),'wrong source '+name);
  const count=await page.locator('.source-reader .code-line').count();
  out.sources.push({name,lines:count});
 }
 await page.getByRole('searchbox',{name:'搜尋架構'}).fill('createMailClient.sendItem');
 await page.locator('.search-result').filter({hasText:'函式'}).first().click();
 await page.locator('.source-reader .code-line').first().waitFor();
 const saved=page.url();await page.reload();await page.locator('.source-reader .code-line').first().waitFor();
 assert(page.url()===saved,'deep link restore failed');
 await page.screenshot({path:'docs/ui/atlas-desktop-code.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});
 await page.locator('.source-reader').screenshot({path:'docs/ui/atlas-mobile-code.png'});
 await page.locator('[data-level="0"]').click();
 await page.getByRole('button',{name:'＋',exact:true}).click();
 assert(await page.locator('.canvas-controls>span').textContent()!=='100%','zoom failed');
 await page.getByRole('button',{name:'重設視野',exact:true}).click();
 assert(await page.locator('.canvas-controls>span').textContent()==='100%','fit failed');
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.getByRole('button',{name:'播放流程',exact:true}).click();
 assert(await page.locator('animateMotion').count()===0,'reduced motion ignored');
 await page.getByRole('button',{name:'暫停',exact:true}).click();
 await page.emulateMedia({reducedMotion:'no-preference'});
 assert(errors.length===0,'page errors '+JSON.stringify(errors));
 return out;
}
