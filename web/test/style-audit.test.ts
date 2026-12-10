import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditText } from '../scripts/style-audit.ts';

test('separates palette colours from colours used directly', () => {
  const css = [
    ':root { --ink: #222; --soft: rgba(0, 0, 0, .1); }',
    '.card { color: var(--ink); border: 1px solid #ddd; }',
    '.tag { background: hsl(20 50% 50%); }',
  ].join('\n');
  const a = auditText('x.css', css);
  assert.deepEqual(a.defines, ['--ink', '--soft']);
  assert.equal(a.tokenColors, 2);
  assert.equal(a.varUses, 1);
  assert.deepEqual(a.colors.map(c => [c.line, c.value]), [[2, '#ddd'], [3, 'hsl(20 50% 50%)']]);
});

test('ignores URL fragments and HTML entities', () => {
  const a = auditText('x.mjs', '<a href="#top">x</a> &#34; <p id="#abc">');
  assert.equal(a.colors.length, 0);
});
