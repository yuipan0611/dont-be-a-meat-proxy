import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, symlink, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {scanArchitecture} from '../scripts/scan-architecture.ts';
import {createPageIndex} from '../public/pages.ts';

async function fixture(t, files: Record<string, string | Buffer>) {
 const dir = await mkdtemp(join(tmpdir(),'hub-map-test-'));
 t.after(() => rm(dir,{recursive:true,force:true}));
 for (const [path,content] of Object.entries(files)) {
  await mkdir(dirname(join(dir,path)),{recursive:true});
  await writeFile(join(dir,path),content);
 }
 return dir;
}

test('unannotated project discovers Next, Python, Go, Java and unknown files',async t=>{
 const dir=await fixture(t,{
  'README.md':'# Classroom app\n\nAn app that shows course dates.\n',
  'app/page.tsx':"import { dates } from '@/lib/dates';\nexport default function Page(){return <h1>{dates()}</h1>}",
  'lib/dates.ts':'export const dates = (): string => "May";',
  'api/routes.py':'from .model import value\ndef index():\n    return value()\n',
  'api/model.py':'def value():\n    return 1\n',
  'cmd/main.go':'package main\nfunc main() { println("hi") }\n',
  'src/App.java':'package example;\npublic class App {\n public static void main(String[] args) { System.out.println("hi"); }\n}',
  'data/info.custom':'inventory only',
 });
 const map=await scanArchitecture(dir);
 assert.equal(map.project,'Classroom app');
 assert.equal(map.description,'An app that shows course dates.');
 for(const id of ['app/page.tsx#Page','lib/dates.ts#dates','api/routes.py#index','cmd/main.go#main','src/App.java#App.main'])assert(map.symbols[id],id);
 assert(map.atlas.imports.some(i=>i.from==='app/page.tsx'&&i.to==='lib/dates.ts'));
 assert(map.atlas.imports.some(i=>i.from==='api/routes.py'&&i.to==='api/model.py'));
 assert(map.atlas.connections.some(c=>c.from!==c.to));
 assert(map.atlas.modules.some(m=>m.path==='data/info.custom'&&!m.sourceId));
 const pages=createPageIndex(map);
 assert.equal(pages.get('home').name,'Classroom app');
 assert(pages.has('code:app/page.tsx#Page'));
 assert(pages.has('module:data/info.custom'));
 assert(map.flows.some(f=>f.steps.length>1));
});

test('YAML customizes copy and flows with deny rules always in force',async t=>{
 const secret='ghp_'+'0123456789'.repeat(4);
 const dir=await fixture(t,{
  'hub-map.yaml': `project: 小組應用
description: 顯示課程
hide: [internal]
services:
  src:
    name: 課程服務
    description: 處理課程
board:
  servicePage:
    id: classroom
    name: 教室系統
    groups:
      - [課程分區, [src], { x: 20, y: 30, columns: 1, tone: core }]
flows:
  - id: start
    name: 從這裡開始
    sources:
      開啟服務: ['src/main.js#start', 'internal/sub/file.js#internal']
    steps:
      - [src, 開啟服務]
`,
  'src/main.js':'export function start() {}',
  'src/local.js':'export function related() {}',
  'src/.env.local':'PRIVATE_MARKER',
  'src/id_rsa':'PRIVATE_MARKER',
  'src/credentials.json':'PRIVATE_MARKER',
  'src/config.js':`const apiKey = "${secret}";`,
  'dist/secret.js':'PRIVATE_MARKER',
  'node_modules/lib/foo.js':'PRIVATE_MARKER',
  'internal/sub/file.js':'export function internal(){ return "PRIVATE_MARKER"; }',
  'src/large.js':' '.repeat(300_000),
 });
 await symlink(join(dir,'src','.env.local'),join(dir,'src','alias.js'));
 const map=await scanArchitecture(dir);
 assert.equal(map.project,'小組應用');
 assert.equal(map.atlas.services.find(s=>s.id==='src').name,'課程服務');
 assert.deepEqual(map.flows.map(f=>f.id),['start']);
 assert.deepEqual(map.board.servicePage.groups,[['課程分區',['src'],{x:20,y:30,columns:1,tone:'core'}]]);
 assert.deepEqual(map.flowSources,{start:{'開啟服務':['src/main.js#start']}});
 assert(!JSON.stringify(map).includes('PRIVATE_MARKER'));
 assert(!JSON.stringify(map).includes('ghp_'));
 for(const path of ['src/.env.local','src/id_rsa','src/credentials.json','dist/secret.js','node_modules/lib/foo.js','internal/sub/file.js','src/alias.js'])assert(!map.atlas.inventory.some(m=>m.path===path),path);
 assert(!map.atlas.modules.find(m=>m.path==='src/large.js').sourceId);
});

test('unknown language stays browsable and malformed supported files retain file metadata',async t=>{
 const dir=await fixture(t,{'assets/part.xyz':'data','legacy/broken.ts':'export function {','bin/tarball.bin':Buffer.from([0,1])});
 const map=await scanArchitecture(dir);
 assert.equal(map.atlas.modules.length,3);
 assert.equal(Object.keys(map.symbols).length,0);
 assert(!map.atlas.modules.find(m=>m.path==='assets/part.xyz').sourceId);
 assert(map.atlas.modules.find(m=>m.path==='legacy/broken.ts').sourceId);
 assert.match(map.atlas.coverage.warnings.join('\n'),/legacy\/broken.ts/);
});

test('static export runs through the Hub CLI and bundles only allowed source',async t=>{
 const dir=await fixture(t,{'src/main.js':'export function start() {}','src/.env':'PRIVATE_MARKER'});
 const {main}=await import('../../client/hub.mts');
 const out=join(dir,'site');
 await main(null,['map',dir,'--out',out]);
 const html=await readFile(join(out,'index.html'),'utf8');
 assert.match(html,/\.\/app\.js/);
 assert.doesNotMatch(html,/\.\/pm\.js/);
 assert.match(await readFile(join(out,'webmcp.js'),'utf8'),/from ['"]\.\/pages\.js['"]/);
 assert.equal(await readFile(join(out,'.nojekyll'),'utf8'),'');
 assert(!JSON.stringify(JSON.parse(await readFile(join(out,'map.json'),'utf8'))).includes('PRIVATE_MARKER'));
 assert.match(await readFile(join(out,'map.json'),'utf8'),/src\/main.js#start/);
});

test('inventory remains usable when a large project reaches its file ceiling',async t=>{
 const dir=await fixture(t,Object.fromEntries(Array.from({length:610},(_,i)=>[`data/asset-${String(i).padStart(3,'0')}.unknown`,'file metadata only'])));
 const map=await scanArchitecture(dir);
 assert.equal(map.atlas.modules.length,600);
 assert.match(map.atlas.coverage.warnings.join('\n'),/掃描上限/);
 assert(!map.atlas.modules.some(m=>m.sourceId));
});

test('relative file and directory dependency evidence is retained across Go and Java',async t=>{
 const dir=await fixture(t,{
  'go.mod':'module example.org/team/app\n',
  'cmd/main.go':'package main\nimport "example.org/team/app/pkg"\nfunc main() { pkg.Run() }',
  'pkg/server.go':'package pkg\nfunc Run() {}',
  'server/App.java':'package web;\nimport model.Item;\npublic class App {\n public Item get() { return new Item(); }\n}',
  'server/model/Item.java':'package model;\npublic class Item {}',
 });
 const map=await scanArchitecture(dir);
 assert(map.atlas.imports.some(i=>i.from==='cmd/main.go'&&i.to==='pkg/server.go'));
 assert(map.atlas.imports.some(i=>i.from==='server/App.java'&&i.to==='server/model/Item.java'));
 assert(map.symbols['server/App.java#App.get']);
});
