import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitMessage, DISCORD_MAX } from '../src/message-split.ts';

test('short text is one part, unchanged', () => {
  assert.deepEqual(splitMessage('喵'), ['喵']);
  assert.deepEqual(splitMessage(''), ['']);
});

test('long text: every part fits, prefers line breaks, loses no words', () => {
  const lines = Array.from({ length: 300 }, (_, i) => `第 ${i} 行：進度更新`);
  const parts = splitMessage(lines.join('\n'));
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= DISCORD_MAX, `part too long: ${p.length}`);
  for (const p of parts) assert.match(p, /進度更新$/, 'cut at a line end');
  assert.equal(parts.join('\n'), lines.join('\n'));
});

test('emoji are never cut in half', () => {
  const parts = splitMessage('😺'.repeat(1500), 101);
  for (const p of parts) {
    assert.ok(p.length <= 101);
    assert.ok(!/[\uD800-\uDBFF]$/.test(p) && !/^[\uDC00-\uDFFF]/.test(p));
  }
  assert.equal(parts.join(''), '😺'.repeat(1500));
});

test('an open code fence is closed and reopened with its language', () => {
  const code = Array.from({ length: 200 }, (_, i) => `const x${i} = ${i};`).join('\n');
  const parts = splitMessage(`看這段：\n\`\`\`ts\n${code}\n\`\`\`\n結束`, 500);
  assert.ok(parts.length > 2);
  for (const p of parts) {
    assert.ok(p.length <= 500);
    assert.equal((p.match(/```/g) ?? []).length % 2, 0, `unbalanced fence in: ${p.slice(0, 40)}`);
  }
  assert.match(parts[1], /^```ts\n/);
  assert.match(parts.at(-1)!, /結束$/);
});

test('no break characters at all still splits by length', () => {
  const parts = splitMessage('a'.repeat(4500));
  assert.deepEqual(parts.map((p) => p.length), [1996, 1996, 508]);
});
