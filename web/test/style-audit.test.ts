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

test('classifies each colour by its own declaration, and finds quoted digit-only hex', () => {
  const a = auditText('x.css', '.gb { --ink: #222; background: #282020; }');
  assert.equal(a.tokenColors, 1);
  assert.deepEqual(a.colors.map(c => c.value), ['#282020']);
  const b = auditText('x.tsx', '<path fill="#101113"/>; const PAW = "#404040"; // see PR #123');
  assert.deepEqual(b.colors.map(c => c.value), ['#101113', '#404040']);
  assert.deepEqual(auditText('x.css', '.a { border: 1px solid #000; }').colors.map(c => c.value), ['#000']);
});

test('ignores URL fragments and HTML entities', () => {
  const a = auditText('x.mjs', '<a href="#top">x</a> &#34; <p id="#abc">');
  assert.equal(a.colors.length, 0);
});
