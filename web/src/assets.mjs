export const csp="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const js='text/javascript; charset=utf-8',css='text/css; charset=utf-8',text='text/plain; charset=utf-8';
export const assets=new Map([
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
 ['/board-licenses.txt',['THIRD_PARTY_LICENSES.txt',text,true]],
]);
