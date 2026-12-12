// Playwright scenario kept as evidence. It was run as a JS function through the Playwright CLI run-code;
// to run it again, strip the types (node:module stripTypeScriptTypes), drop the import and `export default`, and pass the function to run-code,
// or import it from a Playwright script and call it with a page.
import type { Page } from 'playwright';
export default async (page: Page) => {
 const errors=[],csp=[],writes=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')writes.push(r.method()+' '+r.url());});
 page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|violates the|Refused to/.test(m.text()))csp.push(m.text());});
 const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
 const wait=()=>page.waitForTimeout(430);
 const route=id=>'http://127.0.0.1:8084/#'+new URLSearchParams({page:id});
 const current=()=>page.evaluate(()=>document.querySelector('#architecture').dataset.page);
 const transform=()=>page.locator('.react-flow__viewport').getAttribute('style');
 const result={screenshots:[],checks:[],errors,csp,writes};
 await page.setViewportSize({width:1600,height:1000});await page.goto('http://127.0.0.1:8084/');await page.reload();
 await page.locator('.rf-page-card').first().waitFor();await wait();
 await page.evaluate(()=>document.addEventListener('securitypolicyviolation',e=>{window.__boardCsp=(window.__boardCsp??[]).concat(e.violatedDirective);}));
 await page.getByRole('button',{name:'適合畫面',exact:true}).click();await wait();
 await page.screenshot({path:'docs/ui/board-desktop-overview.png'});result.screenshots.push('desktop-overview');
 const canvas=await page.locator('.react-flow__pane').boundingBox();
 const before=await transform();await page.mouse.move(canvas.x+canvas.width*.5,canvas.y+canvas.height*.65);await page.mouse.wheel(0,-200);await wait();const after=await transform();assert(after!==before,'wheel did not zoom');result.checks.push('wheel zoom changes viewport');
 await page.getByRole('button',{name:'適合畫面',exact:true}).click();await wait();
 const beforePan=await transform();const blank=await page.locator('.react-flow__pane').evaluate(el=>{const r=el.getBoundingClientRect();for(let y=90;y<r.height-100;y+=60)for(let x=50;x<r.width-180;x+=70){const t=document.elementFromPoint(r.x+x,r.y+y);if(t?.classList.contains('react-flow__pane'))return {x:r.x+x,y:r.y+y};}throw Error('no blank pane hit');});const px=blank.x,py=blank.y;await page.mouse.move(px,py);await page.mouse.down();await page.mouse.move(px-100,py-35,{steps:12});await page.mouse.up();await wait();assert(await transform()!==beforePan,'pan did not move');result.checks.push('blank-space pan');
 const saved=await transform();await page.getByRole('button',{name:'打開 Hub 協作主機 的白板',exact:true}).click();await wait();assert(await current()==='vps','open VPS failed');
 await page.screenshot({path:'docs/ui/board-desktop-enter.png'});result.screenshots.push('desktop-enter');
 await page.getByRole('button',{name:'協作系統白板',exact:true}).click();await wait();assert(await transform()===saved,'return viewport not restored');result.checks.push('nested board and viewport restoration');
 await page.getByRole('button',{name:'適合畫面',exact:true}).click();await wait();
 await page.getByRole('button',{name:'框選',exact:true}).click();const bounds=await page.locator('.react-flow__pane').boundingBox();await page.mouse.move(bounds.x+5,bounds.y+5);await page.mouse.down();await page.mouse.move(bounds.x+bounds.width-20,bounds.y+bounds.height-125,{steps:18});await page.mouse.up();await wait();const selected=await page.locator('.selection-count').textContent();assert(/已框選 [2-9]/.test(selected),'box selection failed: '+selected);result.checks.push('box selection '+selected);
 await page.getByRole('button',{name:'平移',exact:true}).click();
 await page.getByRole('button',{name:/展開 Mac.*Windows/}).click();await page.getByRole('button',{name:'展開 訊息收發工具',exact:true}).click();
 await page.screenshot({path:'docs/ui/board-desktop-tree.png'});result.screenshots.push('desktop-tree');
 await page.getByRole('searchbox',{name:'搜尋頁面'}).fill('createMailClient.sendItem');await page.locator('.tree-search-result').first().click();await wait();assert((await current()).startsWith('fn:'),'function page missing');
 await page.locator('.rf-open-page').first().click();await page.locator('.board-source .code-line').first().waitFor();assert((await current()).startsWith('code:'),'source child page missing');assert(await page.locator('.board-source .code-line').count()===43,'wrong source range');
 const codeUrl=page.url();await page.reload();await page.locator('.board-source .code-line').first().waitFor();assert(page.url()===codeUrl,'source URL restore');result.checks.push('search collapsed page, function board, code child and URL reload');await wait();await page.screenshot({path:'docs/ui/board-desktop-code.png'});
 await page.getByRole('button',{name:'流程教學',exact:true}).first().click();await wait();await page.getByRole('button',{name:'打開 Mac 交接給 Windows 的白板',exact:true}).click();await wait();await page.getByRole('button',{name:'播放流程',exact:true}).click();await wait();assert(await page.locator('.react-flow__edge.animated').count()>0,'flow not animated');
 await page.getByRole('button',{name:'暫停',exact:true}).click();assert(await page.locator('.react-flow__edge.animated').count()===0,'flow pause failed');await page.getByRole('button',{name:'下一步',exact:true}).click();await wait();await page.screenshot({path:'docs/ui/board-desktop-flow.png'});result.screenshots.push('desktop-flow');result.checks.push('flow start/pause/manual next');
 const edge=page.locator('.react-flow__edge').first();await edge.click({force:true});assert((await page.locator('#architecture-inspector').textContent()).includes('真正呼叫方向'),'edge detail failed');result.checks.push('clickable edge contract');
 await page.setViewportSize({width:390,height:844});await page.goto(route('home'));await page.reload();await page.locator('.rf-page-card').first().waitFor();await wait();await page.screenshot({path:'docs/ui/board-mobile-overview.png'});result.screenshots.push('mobile-overview');
 let size=await page.evaluate(()=>({w:innerWidth,sw:document.documentElement.scrollWidth,h:innerHeight,sh:document.documentElement.scrollHeight}));assert(size.w===size.sw,'mobile horizontal overflow');assert(size.sh<=size.h+1,'mobile root vertical overflow '+JSON.stringify(size));result.checks.push('mobile no page overflow');
 await page.getByRole('button',{name:'目錄',exact:true}).click();await page.getByRole('button',{name:'開啟頁面 Hub VPS',exact:true}).click();await wait();assert(await current()==='vps','mobile directory navigation');await page.screenshot({path:'docs/ui/board-mobile-enter.png'});result.screenshots.push('mobile-enter');
 await page.getByRole('button',{name:'目錄',exact:true}).click();await page.getByRole('button',{name:'展開 訊息檢查站',exact:true}).click();await page.screenshot({path:'docs/ui/board-mobile-tree.png'});result.screenshots.push('mobile-tree');await page.getByRole('button',{name:'關閉目錄',exact:true}).click();
 await page.goto(route('flow:handoff'));await page.locator('.rf-page-card').first().waitFor();await wait();await page.getByRole('button',{name:'播放流程',exact:true}).click();await wait();await page.getByRole('button',{name:'暫停',exact:true}).click();await page.screenshot({path:'docs/ui/board-mobile-flow.png'});result.screenshots.push('mobile-flow');
 await page.emulateMedia({reducedMotion:'reduce'});await page.getByRole('button',{name:'播放流程',exact:true}).click();await wait();assert(await page.locator('.react-flow__edge.animated').count()===0,'reduced motion ignored');await page.getByRole('button',{name:'暫停',exact:true}).click();await page.emulateMedia({reducedMotion:'no-preference'});result.checks.push('reduced motion suppresses flow animation');
 csp.push(...await page.evaluate(()=>window.__boardCsp??[]));assert(!errors.length,'page errors '+JSON.stringify(errors));assert(!csp.length,'CSP violation '+JSON.stringify(csp));assert(!writes.length,'UI made write requests '+JSON.stringify(writes));return result;
}
