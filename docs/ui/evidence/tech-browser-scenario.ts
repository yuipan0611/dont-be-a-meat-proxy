// Playwright scenario kept as evidence. It was run as a JS function through the Playwright CLI run-code;
// to run it again, strip the types (node:module stripTypeScriptTypes), drop the import and `export default`, and pass the function to run-code,
// or import it from a Playwright script and call it with a page.
import type { Page } from 'playwright';
export default async (page: Page) => {
 const errors=[],csp=[],writes=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')writes.push(r.method()+' '+r.url());});page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|violates the|Refused to/.test(m.text()))csp.push(m.text());});
 const assert=(x,m)=>{if(!x)throw Error(m);},wait=()=>page.waitForTimeout(540),base='http://127.0.0.1:8085/';
 const result={screenshots:[],checks:[],contrast:[],fonts:[],errors,csp,writes};
 const route=id=>base+'#'+new URLSearchParams({page:id});const current=()=>page.locator('#architecture').getAttribute('data-page');
 const shot=async(device,name)=>{const path=`docs/ui/tech-${device}-${name}.png`;await wait();await page.screenshot({path});result.screenshots.push(path);};
 for(const device of ['desktop','mobile']){
  await page.setViewportSize(device==='desktop'?{width:1600,height:1000}:{width:390,height:844});await page.goto(base);await page.reload();await page.locator('.rf-page-card').first().waitFor();await page.evaluate(()=>document.fonts.ready);await wait();
  if(device==='desktop'){await page.getByRole('button',{name:'適合畫面',exact:true}).click();await wait();}
  await shot(device,'overview');
  const size=await page.evaluate(()=>({w:innerWidth,sw:document.documentElement.scrollWidth,h:innerHeight,sh:document.documentElement.scrollHeight}));assert(size.w===size.sw&&size.sh<=size.h+1,device+' overflow '+JSON.stringify(size));result.checks.push(device+' no page overflow');
  const measurements=await page.evaluate(()=>{
   const rgb=s=>{const v=s.match(/[\d.]+/g).map(Number);return [v[0],v[1],v[2],v[3]??1];};
   const blend=(fg,bg)=>[0,1,2].map(i=>fg[i]*fg[3]+bg[i]*(1-fg[3])).concat([1]);
   const lum=c=>c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
   function background(el){const chain=[];for(let p=el;p;p=p.parentElement)chain.unshift(p);let c=[8,12,18,1];for(const p of chain)c=blend(rgb(getComputedStyle(p).backgroundColor),c);return c;}
   return ['.board-page-heading h1','.board-page-heading p','.tree-page','.board-inspector .detail-lead','.rf-page-card h3','.rf-page-card p','.rf-open-page','.board-hint','.sidebar-footer','.board-status'].map(selector=>{const e=document.querySelector(selector),s=getComputedStyle(e),fg=rgb(s.color),bg=background(e),a=lum(blend(fg,bg)),b=lum(bg);return{selector,foreground:s.color,background:bg.slice(0,3).map(Math.round),ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),font:s.fontFamily};});
  });for(const m of measurements){assert(m.ratio>=4.5,device+' contrast '+JSON.stringify(m));result.contrast.push({device,...m});}
  if(device==='desktop'){
   const vps=page.locator('.rf-page-card[data-node="vps"]');await vps.hover();await wait();assert(await page.locator('.rf-edge-related').count()>0,'hover did not highlight edges');const glow=await vps.evaluate(e=>getComputedStyle(e).boxShadow);assert(glow!=='none','hover glow missing');await vps.locator('h3').click();assert(await page.locator('.tree-row.canvas-linked[data-page-id="vps"]').count()===1,'canvas selection tree sync failed');
   await page.locator('.tree-row[data-page-id="service:client"] .tree-page').hover();await wait();assert(await page.locator('.rf-page-card[data-node="mac"].is-highlighted').count()===1,'tree hover canvas sync failed');result.checks.push('card hover glow, related edges, canvas/tree bidirectional highlight');
   await page.getByRole('button',{name:'打開 Hub 協作主機 的白板',exact:true}).click();
  }else{await page.getByRole('button',{name:'目錄',exact:true}).click();await page.getByRole('button',{name:'開啟頁面 Hub VPS',exact:true}).click();}
  await wait();assert(await current()==='vps','enter nested page failed');await shot(device,'enter');
  if(device==='mobile')await page.getByRole('button',{name:'目錄',exact:true}).click();
  await page.getByRole('button',{name:/展開 Mac.*Windows/}).click();await page.getByRole('button',{name:'展開 訊息收發工具',exact:true}).click();await shot(device,'tree');if(device==='mobile')await page.getByRole('button',{name:'關閉目錄',exact:true}).click();
  if(device==='desktop'){await page.keyboard.press('Meta+k');}else await page.getByRole('button',{name:'搜尋並跳到頁面',exact:true}).click();
  await page.getByRole('dialog',{name:'搜尋並跳到架構頁面'}).waitFor();const input=page.getByRole('combobox',{name:'命令面板搜尋'});await input.fill('sendItem');await shot(device,'command');assert(await input.evaluate(e=>e===document.activeElement),'command input not focused');
  const optionCount=await page.getByRole('option').count();assert(optionCount>0,'command search missing results');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');await wait();assert((await current()).startsWith('fn:'),'command did not jump function page');result.checks.push(device+' command keyboard search and page jump');
  await page.locator('.rf-open-page').first().click();await page.locator('.board-source .code-line').first().waitFor();await wait();assert(await page.locator('.board-source .code-line').count()===43,'source range changed');await shot(device,'code');
  if(device==='desktop'){
   const font=await page.evaluate(()=>({inter:document.fonts.check('13px Inter'),mono:document.fonts.check('13px "Geist Mono"'),code:getComputedStyle(document.querySelector('.code-line code')).fontFamily}));assert(font.inter&&font.mono&&font.code.includes('Geist Mono'),'selfhosted fonts missing');result.fonts.push(font);
   await page.keyboard.press('Control+k');await input.waitFor();await page.keyboard.press('Escape');assert(await page.getByRole('dialog',{name:'搜尋並跳到架構頁面'}).count()===0,'Escape did not close command');result.checks.push('Ctrl K and Escape close focus');
  }
  await page.goto(route('flow:handoff'));await page.locator('.rf-page-card').first().waitFor();await wait();await page.getByRole('button',{name:'播放流程',exact:true}).click();await wait();assert(await page.locator('.rf-flow-signal animateMotion').count()>=1,'flow luminous dot missing');assert(await page.getByRole('button',{name:'暫停',exact:true}).locator('svg path').getAttribute('d')==='M8 4v16M16 4v16','running pause glyph wrong');await shot(device,'flow');
  await page.emulateMedia({reducedMotion:'reduce'});await wait();assert(await page.locator('.rf-flow-signal').count()===0,'live reduced motion did not remove signals');assert(await page.locator('.rf-page-card').first().evaluate(e=>getComputedStyle(e).transitionDuration)==='0s','reduced motion transition remains');await page.getByRole('button',{name:'暫停',exact:true}).click();assert(await page.getByRole('button',{name:'播放流程',exact:true}).locator('svg path').getAttribute('d')==='m8 4 12 8-12 8Z','paused play glyph wrong');await page.emulateMedia({reducedMotion:'no-preference'});result.checks.push(device+' live signal pulse and reduced motion');
 }
 assert(!errors.length,'page errors '+JSON.stringify(errors));assert(!csp.length,'CSP '+JSON.stringify(csp));assert(!writes.length,'writes '+JSON.stringify(writes));return result;
}
