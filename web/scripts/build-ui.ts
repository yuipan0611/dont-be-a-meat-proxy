import {build} from 'esbuild';
import type {BuildOptions,LogLevel} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
const web=resolve(dirname(fileURLToPath(import.meta.url)),'..');
// Browser page scripts written in TypeScript (public/<name>.ts). Each file only has its types stripped,
// without bundling, so it stays the same classic or module script and is served at /<name>.js.
export const pageScripts=['welcome','pawprint-team','pawprint-onboarding','team-onboarding','git-board-host','chat','pm','for-agents'];
export async function buildUI(outdir=resolve(web,'.generated/ui'),logLevel: LogLevel='info'){
 await mkdir(outdir,{recursive:true});
const shared: BuildOptions={metafile:true,outdir,bundle:true,minify:true,format:'esm',target:['es2022'],legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'},logLevel};
const results=await Promise.all([
 build({...shared,entryPoints:{board:resolve(web,'public/board.jsx')}}),
 build({...shared,entryPoints:{'pawprint-team-board':resolve(web,'ui/team-board.tsx')},jsx:'automatic',external:['/fonts/*']}),
 build({...shared,entryPoints:{'pawprint-chat-inbox':resolve(web,'ui/chat-inbox.tsx')},jsx:'automatic',external:['/fonts/*','/brand/*']}),
 build({metafile:true,outdir,bundle:false,target:['es2022'],charset:'utf8',logLevel,entryPoints:pageScripts.map(name=>resolve(web,`public/${name}.ts`))}),
]);
const inputs=results.flatMap(result=>Object.keys(result.metafile.inputs));
const packageNames=[...new Set(inputs.map(path=>path.match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean))].sort();
const licenses=await Promise.all(packageNames.map(async name=>{
 const dir=resolve(web,'node_modules',name),pkg=JSON.parse(await readFile(resolve(dir,'package.json'),'utf8'));
 let content;for(const path of ['LICENSE','LICENSE.txt','LICENSE.md']){try{content=await readFile(resolve(dir,path),'utf8');break;}catch{}}
 if(!content&&name==='react-compiler-runtime')content=await readFile(resolve(web,'node_modules/react/LICENSE'),'utf8');
 if(!content)throw Error(`License not found: ${name}`);
 return `${name} ${pkg.version}\n${content}`;
}));
await writeFile(resolve(outdir,'THIRD_PARTY_LICENSES.txt'),licenses.join('\n\n--------------------\n\n'));
}
if(process.argv[1]===fileURLToPath(import.meta.url))await buildUI();
