export const csp="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const js='text/javascript; charset=utf-8',css='text/css; charset=utf-8',text='text/plain; charset=utf-8';
// [file, content type, built by esbuild?]
export type Asset = readonly [file: string, type: string, built?: boolean];
export const agentGuideAssets=new Map<string, Asset>([
 ['/for-agents',['for-agents.html','text/html; charset=utf-8']],
 ['/for-agents.md',['for-agents.md','text/markdown; charset=utf-8']],
 ['/for-agents.js',['for-agents.js',js,true]],
 ['/llms.txt',['llms.txt',text]],
]);
// L-14 聊天頁的貓咪頭像（9 種毛色，來源 nekonode-site）：頭像 <id>.png 與走路連續圖 <id>-walk.png（8 格）。
export const catCoats=['original','black','white','blue','orange-tabby','tuxedo','calico','tortoiseshell','colorpoint'];
const catAssets=catCoats.flatMap((id): [string, Asset][]=>[[`/brand/cats/${id}.png`,[`brand/cats/${id}.png`,'image/png']],[`/brand/cats/${id}-walk.png`,[`brand/cats/${id}-walk.png`,'image/png']]]);
// [file, content type, built?]: built files come from .generated/ui (scripts/build-ui.ts), the rest from public/.
export const assets=new Map<string, Asset>([
 ['/tokens.css',['tokens.css',css]],
 ['/welcome.css',['welcome.css',css]],
 ['/welcome.js',['welcome.js',js,true]],
 ['/paste-demo.js',['paste-demo.js',js,true]],
 ['/paste-demo.css',['paste-demo.css',css,true]],
 ['/pawprint-team.js',['pawprint-team.js',js,true]],
 ['/pawprint-team.css',['pawprint-team.css',css]],
 ['/pawprint-onboarding.js',['pawprint-onboarding.js',js,true]],
 ['/pawprint-onboarding.css',['pawprint-onboarding.css',css]],
 ['/team-onboarding.css',['team-onboarding.css',css]],
 ['/team-onboarding.js',['team-onboarding.js',js,true]],
 ['/brand/black.png',['brand/cats/black.png','image/png']],
 ['/brand/calico.png',['brand/cats/calico.png','image/png']],
 ['/brand/black-walk.png',['brand/cats/black-walk.png','image/png']],
 ['/brand/demo-qr.svg',['brand/demo-qr.svg','image/svg+xml']],
 ['/brand/pointer.svg',['brand/pointer.svg','image/svg+xml']],
 ['/brand/pawprint-cat.svg',['brand/pawprint-cat.svg','image/svg+xml']],
 ['/brand/paw.svg',['brand/paw.svg','image/svg+xml']],
 ['/git-board-host.js',['git-board-host.js',js,true]],
 ['/git-board-host.css',['git-board-host.css',css]],
 ...catAssets,
 ['/chat.js',['chat.js',js,true]],
 ['/chat.css',['chat.css',css]],
 ['/manifest.webmanifest',['manifest.webmanifest','application/manifest+json; charset=utf-8']],
 ...agentGuideAssets,
 ['/webmcp.js',['webmcp.js',js,true]],
 ['/pm.css',['pm.css',css]],
 ['/pm.js',['pm.js',js,true]],
 ['/favicon.ico',['brand/nekonode-app-icon.svg','image/svg+xml']],
 ['/brand/nekonode-app-icon.svg',['brand/nekonode-app-icon.svg','image/svg+xml']],
 ['/brand/nekonode-round-face.svg',['brand/nekonode-round-face.svg','image/svg+xml']],
 ['/brand/nekonode-google-120.png',['brand/nekonode-google-120.png','image/png']],
 ['/brand/nekonode-discord-512.png',['brand/nekonode-discord-512.png','image/png']],
 ['/explorer.js',['explorer.js',js,true]],
 ['/app.js',['app.js',js,true]],
 ['/style.css',['style.css',css]],
 ['/tech.css',['tech.css',css]],
 ['/fonts/inter-latin.woff2',['fonts/inter-latin.woff2','font/woff2']],
 ['/fonts/geist-mono-latin.woff2',['fonts/geist-mono-latin.woff2','font/woff2']],
 ['/font-licenses.txt',['fonts/LICENSES.txt',text]],
 ['/pages.js',['pages.js',js,true]],
 ['/board.js',['board.js',js,true]],
 ['/board.css',['board.css',css,true]],
 ['/pawprint-team-board.js',['pawprint-team-board.js',js,true]],
 ['/pawprint-team-board.css',['pawprint-team-board.css',css,true]],
 ['/pawprint-chat-inbox.js',['pawprint-chat-inbox.js',js,true]],
 ['/pawprint-chat-inbox.css',['pawprint-chat-inbox.css',css,true]],
 ['/board-licenses.txt',['THIRD_PARTY_LICENSES.txt',text,true]],
]);
