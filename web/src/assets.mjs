export const csp="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const js='text/javascript; charset=utf-8',css='text/css; charset=utf-8',text='text/plain; charset=utf-8';
export const agentGuideAssets=new Map([
 ['/for-agents',['for-agents.html','text/html; charset=utf-8']],
 ['/for-agents.md',['for-agents.md','text/markdown; charset=utf-8']],
 ['/for-agents.js',['for-agents.js',js]],
 ['/llms.txt',['llms.txt',text]],
]);
// L-14 聊天頁的貓咪頭像（9 種毛色，來源 nekonode-site）：頭像 <id>.png 與走路連續圖 <id>-walk.png（8 格）。
export const catCoats=['original','black','white','blue','orange-tabby','tuxedo','calico','tortoiseshell','colorpoint'];
const catAssets=catCoats.flatMap(id=>[[`/brand/cats/${id}.png`,[`brand/cats/${id}.png`,'image/png']],[`/brand/cats/${id}-walk.png`,[`brand/cats/${id}-walk.png`,'image/png']]]);
export const assets=new Map([
 ['/welcome.css',['welcome.css',css]],
 ['/welcome.js',['welcome.js',js]],
 ['/pawprint-team.js',['pawprint-team.js',js]],
 ['/pawprint-team.css',['pawprint-team.css',css]],
 ['/brand/pawprint-cat.svg',['brand/pawprint-cat.svg','image/svg+xml']],
 ['/git-board-host.js',['git-board-host.js',js]],
 ['/git-board-host.css',['git-board-host.css',css]],
 ...catAssets,
 ['/chat.js',['chat.js',js]],
 ['/chat.css',['chat.css',css]],
 ['/manifest.webmanifest',['manifest.webmanifest','application/manifest+json; charset=utf-8']],
 ...agentGuideAssets,
 ['/webmcp.js',['webmcp.js',js]],
 ['/pm.css',['pm.css',css]],
 ['/pm.js',['pm.js',js]],
 ['/favicon.ico',['brand/nekonode-app-icon.svg','image/svg+xml']],
 ['/brand/nekonode-app-icon.svg',['brand/nekonode-app-icon.svg','image/svg+xml']],
 ['/brand/nekonode-round-face.svg',['brand/nekonode-round-face.svg','image/svg+xml']],
 ['/brand/nekonode-google-120.png',['brand/nekonode-google-120.png','image/png']],
 ['/brand/nekonode-discord-512.png',['brand/nekonode-discord-512.png','image/png']],
 ['/explorer.js',['explorer.js',js]],
 ['/app.js',['app.js',js]],
 ['/style.css',['style.css',css]],
 ['/tech.css',['tech.css',css]],
 ['/fonts/inter-latin.woff2',['fonts/inter-latin.woff2','font/woff2']],
 ['/fonts/geist-mono-latin.woff2',['fonts/geist-mono-latin.woff2','font/woff2']],
 ['/font-licenses.txt',['fonts/LICENSES.txt',text]],
 ['/pages.js',['pages.js',js]],
 ['/board.js',['board.js',js,true]],
 ['/board.css',['board.css',css,true]],
 ['/pawprint-team-board.js',['pawprint-team-board.js',js,true]],
 ['/pawprint-team-board.css',['pawprint-team-board.css',css,true]],
 ['/board-licenses.txt',['THIRD_PARTY_LICENSES.txt',text,true]],
]);
