#!/usr/bin/env node
// 下載固定版本的 draw.io（diagrams.net，Apache-2.0）網頁版靜態檔，驗證 sha256 後解壓到指定目錄。
// 用法：node scripts/fetch-drawio.mjs [輸出目錄，預設 web/.generated/drawio]
// 只取前端靜態檔：排除 Java 伺服器部分（WEB-INF、META-INF）、service worker（避免在本站註冊背景程式）與 plugins。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DRAWIO_VERSION = 'v32.6.10';
export const DRAWIO_SHA256 = 'a57b06b3b6a876a351dacfe65d027d9509319cd030e9bacf6ae04a034d66a38f';
const url = `https://github.com/jgraph/drawio/releases/download/${DRAWIO_VERSION}/draw.war`;
const excluded = ['WEB-INF/*', 'META-INF/*', 'service-worker.js', 'service-worker.js.map', 'workbox-*.js', 'workbox-*.js.map', 'plugins/*'];

// 暫存資料夾放在目的地旁邊（同一個磁碟），最後的 rename 才不會因為 /tmp 在別的磁碟而失敗（EXDEV）。
export function stagingDirFor(target) {
  mkdirSync(dirname(target), { recursive: true });
  return mkdtempSync(join(dirname(target), '.drawio-staging-'));
}

export async function fetchDrawio(outDir) {
  const target = resolve(outDir);
  const marker = join(target, 'DRAWIO_VERSION');
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === DRAWIO_VERSION) return { target, skipped: true };
  const work = stagingDirFor(target);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`下載 draw.io 失敗：HTTP ${res.status}`);
    const war = Buffer.from(await res.arrayBuffer());
    const sum = createHash('sha256').update(war).digest('hex');
    if (sum !== DRAWIO_SHA256) throw new Error(`draw.io 檔案雜湊不符（預期 ${DRAWIO_SHA256}，實際 ${sum}），已停止`);
    const warPath = join(work, 'draw.war');
    writeFileSync(warPath, war);
    const staging = join(work, 'out');
    mkdirSync(staging);
    execFileSync('unzip', ['-q', warPath, '-d', staging, '-x', ...excluded], { stdio: 'inherit' });
    writeFileSync(join(staging, 'DRAWIO_VERSION'), DRAWIO_VERSION + '\n');
    // Apache-2.0 授權全文（draw.war 本身沒有附在根目錄），隨靜態檔一起提供：/drawio/LICENSE.txt
    copyFileSync(fileURLToPath(new URL('../public/vendor/drawio-LICENSE.txt', import.meta.url)), join(staging, 'LICENSE.txt'));
    rmSync(target, { recursive: true, force: true });
    renameSync(staging, target);
    return { target, skipped: false };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // fileURLToPath 會正確還原路徑中的空白等字元；URL.pathname 不會。
  const out = process.argv[2] ?? fileURLToPath(new URL('../.generated/drawio', import.meta.url));
  const { target, skipped } = await fetchDrawio(out);
  console.log(skipped ? `draw.io ${DRAWIO_VERSION} 已存在：${target}` : `draw.io ${DRAWIO_VERSION} 已安裝到 ${target}`);
}
