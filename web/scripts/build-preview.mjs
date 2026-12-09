// Builds the click-through preview (ui/preview.tsx) into .generated/preview/ as plain files for an
// artifact page: index.html, preview.js, preview.css, the Inter font and a small architecture map.
// All data is demo data answered in the browser; see ui/preview.tsx.
import {build} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
const web=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const out=resolve(web,'.generated/preview');
await mkdir(out,{recursive:true});
const fonts={name:'site-fonts',setup(b){b.onResolve({filter:/^\/fonts\//},a=>({path:resolve(web,'public'+a.path)}));}};
await build({entryPoints:[resolve(web,'ui/preview.tsx')],outdir:out,entryNames:'preview',assetNames:'[name]',bundle:true,minify:true,format:'esm',target:['es2022'],jsx:'automatic',
  loader:{'.woff2':'file'},publicPath:'./',plugins:[fonts],define:{'process.env.NODE_ENV':'"production"'},logLevel:'info'});
let map={nodes:[],edges:[]};
try{const m=JSON.parse(await readFile(resolve(web,'.generated/architecture.json'),'utf8'));map={project:m.project,description:m.description,repo:m.repo,nodes:m.nodes,edges:m.edges};}catch{}
await writeFile(resolve(out,'architecture.json'),JSON.stringify(map));
await writeFile(resolve(out,'index.html'),`<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hub Web App 預覽</title>
<meta name="claude:search" content="Click-through preview of the Hub team web app redesign: a light, paper-toned infinite whiteboard with a cat-arm Git graph, agent cards, sticky notes and design version frames, plus team list, invite page with a black-cat QR code, join page and sign-in page. All data is sample data kept in the browser.">
<link rel="stylesheet" href="preview.css">
</head>
<body>
<div id="root"><p style="font:15px system-ui;padding:24px;color:#6b6359">載入預覽中…</p></div>
<script type="module" src="preview.js"></script>
</body>
</html>
`);
console.log('preview ready:',out);
