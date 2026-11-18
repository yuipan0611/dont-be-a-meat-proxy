import {extractJavaScript,scanArchitecture} from './scan-architecture.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const root=fileURLToPath(new URL('../../',import.meta.url));
export function extractFunctions(text,path){
 return extractJavaScript(text,path).symbols;
}

export async function build(){
 const output=await scanArchitecture(root,{sourceRevision:process.env.SOURCE_REVISION});
 await mkdir(resolve(root,'web/.generated'),{recursive:true});
 await writeFile(resolve(root,'web/.generated/architecture.json'),JSON.stringify(output));
 return output;
}
if(process.argv[1]===fileURLToPath(import.meta.url))await build();
