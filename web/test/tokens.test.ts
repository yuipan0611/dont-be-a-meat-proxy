// Shared colour tokens: every stylesheet that uses --nk-* loads tokens.css first,
// and every token it uses is defined there (an undefined var() would silently drop the colour).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const web=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const read=(path:string)=>readFileSync(resolve(web,path),'utf8');
const defined=new Set([...read('public/tokens.css').matchAll(/(--nk-[\w-]+)\s*:/g)].map(m=>m[1]));
const users:[string,string][]=[
 ['ui/styles.css','@import "../public/tokens.css";'],
 ['public/pawprint-onboarding.css','@import url("/tokens.css");'],
 ['public/welcome.css','@import url("/tokens.css");'],
 ['public/pawprint-team.css','@import url("/tokens.css");'],
 ['public/pm.css','@import url("/tokens.css");'],
 ['public/chat.css','@import url("/tokens.css");'],
];

test('tokens.css is served as a static asset', ()=>{
 assert.match(read('src/assets.mjs'),/\['\/tokens\.css',\['tokens\.css',css\]\]/);
});

for(const [file,line] of users){
 test(`${file} imports tokens.css first and uses only defined tokens`, ()=>{
  const css=read(file);
  assert.equal(css.split('\n')[0],line);
  const used=[...css.matchAll(/var\((--nk-[\w-]+)\)/g)].map(m=>m[1]);
  assert.ok(used.length>0);
  for(const name of used)assert.ok(defined.has(name),`${file}: ${name} is not defined in tokens.css`);
 });
}
