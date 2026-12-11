// 提供自架的 draw.io（diagrams.net，Apache-2.0）網頁版靜態檔，給架構白板的「用 draw.io 編輯」嵌入使用。
// 檔案由 scripts/fetch-drawio.mjs 下載並驗證 sha256；正式機以唯讀方式掛進容器。
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

// draw.io 本身用到行內 script 與 eval，所以它有自己較寬的政策；但一律只限本站，不連任何外部網站，
// 而且只能被本站嵌入（frame-ancestors 'self'）。本站其他頁面維持原本嚴格的政策。
export const drawioCsp = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; " +
  "frame-ancestors 'self'; base-uri 'self'; form-action 'none'; object-src 'none'";

const types = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json; charset=utf-8'], ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'], ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.gif', 'image/gif'],
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.ico', 'image/x-icon'], ['.webp', 'image/webp'],
  ['.woff', 'font/woff'], ['.woff2', 'font/woff2'], ['.ttf', 'font/ttf'], ['.otf', 'font/otf'], ['.eot', 'application/vnd.ms-fontobject'],
  ['.map', 'application/json; charset=utf-8'], ['.wasm', 'application/wasm'],
]);

// 回傳 true 表示已處理（含錯誤回應）。pathname 是 /drawio 或 /drawio/ 開頭的網址路徑。
export async function serveDrawio(req, res, pathname, dir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('不支援此操作');
  }
  const notFound = () => { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('找不到此檔案'); };
  if (!dir) return notFound();
  let relative;
  try { relative = decodeURIComponent(pathname.replace(/^\/drawio\/?/, '')); } catch { return notFound(); }
  if (relative === '' || relative.endsWith('/')) relative += 'index.html';
  // 拒絕跳出目錄的路徑（..）、空字元與反斜線；再用實際路徑二次確認仍在 draw.io 目錄內。
  if (relative.includes('\0') || relative.includes('\\') || relative.split('/').some(part => part === '..' || part === '.')) return notFound();
  const root = resolve(dir), file = resolve(root, relative);
  if (!file.startsWith(root + sep)) return notFound();
  const type = types.get(extname(file).toLowerCase());
  if (!type) return notFound();
  let info;
  try { info = await stat(file); } catch { return notFound(); }
  if (!info.isFile()) return notFound();
  res.setHeader('Content-Security-Policy', drawioCsp);
  // 版本固定的靜態檔可以快取；只給登入者，所以用 private。
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size });
  if (req.method === 'HEAD') return res.end();
  await new Promise((done, fail) => {
    const stream = createReadStream(file);
    stream.on('error', fail);
    res.on('close', done);
    stream.pipe(res);
  }).catch(() => res.destroy());
}
