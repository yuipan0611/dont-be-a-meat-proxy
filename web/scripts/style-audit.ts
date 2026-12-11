// Style audit for the MVP → new visual style switch (see MVP.md at the repo root).
// Lists, per front-end file, the CSS variables it defines, how often it uses var(--…),
// and every hard-coded colour (#hex, rgb(), hsl()) with its line number, so an AI or a
// person can find everything that has to change when the palette is replaced.
//
//   node web/scripts/style-audit.ts            # summary table (Markdown)
//   node web/scripts/style-audit.ts --colors   # also list every hard-coded colour by line
//   node web/scripts/style-audit.ts --json     # machine-readable
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface FileAudit {
  file: string;
  defines: string[];
  varUses: number;
  /** Colours on lines that define a CSS variable: these are the palette itself. */
  tokenColors: number;
  /** Colours used directly, outside a variable definition: these must be replaced one by one. */
  colors: { line: number; value: string }[];
}

const SCAN = /^web\/(public|ui|src|git-board\/(public|src))\/.+\.(css|tsx|ts|jsx|js|mjs|html)$/;
const SKIP = /\/(vendor|fonts|brand)\/|\.d\.ts$/;
const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)/g;
const DEFINE = /(?<![\w-])(--[A-Za-z0-9-]+)\s*:/g;

export function auditText(file: string, text: string): FileAudit {
  const defines = new Set<string>();
  const colors: FileAudit['colors'] = [];
  let varUses = 0, tokenColors = 0;
  text.split('\n').forEach((line, index) => {
    for (const m of line.matchAll(DEFINE)) defines.add(m[1]);
    varUses += line.split('var(--').length - 1;
    for (const m of line.matchAll(COLOR)) {
      const before = line.slice(0, m.index);
      // Skip URL fragments and HTML entities such as href="#top" or &#34;.
      if (/&$/.test(before) || /(href|src|id)=["'][^"']*$/.test(before)) continue;
      // A digits-only "#123" can be a colour (#000) or a reference such as "PR #123" or "第 #12 步".
      if (/^#[0-9]+$/.test(m[0]) && (![3, 4, 6, 8].includes(m[0].length - 1)
        || /[\p{L}\p{N}_]$/u.test(before) || /\b(PR|pr|issue|Issue|ticket|step|No\.?)\s*$/.test(before))) continue;
      // Palette colour = inside the value of a custom property (--name: …) in the same declaration.
      const declaration = before.slice(Math.max(before.lastIndexOf(';'), before.lastIndexOf('{'), before.lastIndexOf('}')) + 1);
      if (/^\s*--[A-Za-z0-9-]+\s*:/.test(declaration)) tokenColors++;
      else colors.push({ line: index + 1, value: m[0] });
    }
  });
  return { file, defines: [...defines].sort(), varUses, tokenColors, colors };
}

export function auditRepo(root: string): FileAudit[] {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(f => SCAN.test(f) && !SKIP.test(f));
  return files.map(f => auditText(f, readFileSync(join(root, f), 'utf8')))
    .filter(a => a.defines.length || a.varUses || a.colors.length);
}

function main(argv: string[]) {
  const root = relative(process.cwd(), join(dirname(fileURLToPath(import.meta.url)), '../..')) || '.';
  const audits = auditRepo(root);
  if (argv.includes('--json')) return console.log(JSON.stringify(audits, null, 2));
  console.log('| 檔案 | 定義的變數 | 變數裡的顏色 | var() 次數 | 直接寫死的顏色 |\n| --- | --- | --- | --- | --- |');
  for (const a of audits) console.log(`| ${a.file} | ${a.defines.length} | ${a.tokenColors} | ${a.varUses} | ${a.colors.length} |`);
  const total = audits.reduce((n, a) => n + a.colors.length, 0);
  console.log(`\n共 ${audits.length} 個檔案，直接寫死的顏色 ${total} 處。`);
  if (argv.includes('--colors')) {
    for (const a of audits.filter(x => x.colors.length)) {
      console.log(`\n${a.file}`);
      for (const c of a.colors) console.log(`  ${c.line}: ${c.value}`);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
