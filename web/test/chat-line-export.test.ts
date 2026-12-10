import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LineExportError, parseLineExport } from '../src/chat-inbox/line-export.ts';

// 合成的匯出檔（不含任何真實組員資料）。
const fixture = readFileSync(new URL('../../fixtures/chat-inbox/line-export-synthetic.txt', import.meta.url), 'utf8');

test('parses a zh-TW LINE export: days, quoted multi-line, notes, media, system lines', () => {
  const r = parseLineExport(fixture);
  assert.equal(r.title, '測試小組');
  assert.deepEqual([r.firstDay, r.lastDay], ['2026-11-30', '2026-12-01']);
  assert.deepEqual(r.messages.map(m => [m.sent_at.slice(5, 16), m.speaker, m.kind, m.body]), [
    ['11-30T09:00', '', 'system', '小貓A已新增小貓B至群組。'],
    ['11-30T14:32', '小貓A', 'text', '@All 下次討論 12/3(四)下午2點\n這時段要簽到\n若有問題可以私訊我'],
    ['11-30T14:33', '小貓B', 'text', '好'],
    ['11-30T14:33', '小貓B', 'media', '[貼圖]'],
    ['11-30T14:34', '小貓B', 'text', '他說 "明天見"'],
    ['11-30T14:35', '小貓C', 'text', '[記事本] 分工\n\n爬蟲：小貓B\n前端：小貓C'],
    ['11-30T14:36', '小貓C', 'text', '密碼: [已遮蔽:secret] 不要外流'],
    ['11-30T14:36', '小貓C', 'text', '好'],
    ['11-30T14:36', '小貓C', 'text', '好'],
    ['12-01T13:05', '小貓A', 'text', '已確認改 12/9'],
    ['12-01T13:06', '', 'system', '小貓A已收回訊息'],
    ['12-01T13:07', '小貓B', 'text', '2026/12/02（三）\n14:00\t這行在引號裡'],
  ]);
  assert.deepEqual(r.stats, { text: 9, media: 1, system: 2 });
  assert.equal(r.messages[0].sent_at, '2026-11-30T09:00:00+08:00');
  assert.deepEqual(r.messages[6].masked, ['labelled-secret']);
  assert.ok(!JSON.stringify(r).includes('hunter22'), 'secrets never leave the parser');
});

test('keys are stable, ignore the exporter nickname, and count repeats in the same minute', () => {
  const a = parseLineExport(fixture).messages;
  const b = parseLineExport(fixture.replace(/\n/g, '\r\n').replace(/小貓C\t好/g, '阿C\t好')).messages;
  assert.deepEqual(a.map(m => m.key), b.map(m => m.key));
  const [first, second] = a.filter(m => m.body === '好' && m.speaker === '小貓C');
  assert.notEqual(first.key, second.key);
  assert.match(first.key, /^line:[a-f0-9]{64}$/);
  // A later export that starts with the same chat keeps the old keys, so only new messages are added.
  const longer = parseLineExport(fixture + '\n2026/12/02（三）\n09:00\t小貓A\t新訊息\n').messages;
  assert.deepEqual(longer.slice(0, a.length).map(m => m.key), a.map(m => m.key));
  assert.equal(longer.length, a.length + 1);
});

test('rejects files that are not LINE exports, empty or too large', () => {
  const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof LineExportError ? e.code : 'other'; } return 'none'; };
  assert.equal(code(() => parseLineExport('hello\n2026/11/30\n10:00\ta\tb')), 'not_line');
  assert.equal(code(() => parseLineExport('[LINE] 空的聊天記錄\n儲存日期： 2026/12/10 20:30\n')), 'empty');
  assert.equal(code(() => parseLineExport('[LINE] x\n' + 'a'.repeat(2 * 1024 * 1024))), 'too_large');
});

test('accepts a BOM, English header and AM/PM times', () => {
  const r = parseLineExport('﻿[LINE] Chat history in Cat Team\n\n2026/12/01 Tue\n1:05 PM\tCat A\tmeeting moved\n12:10 AM\tCat B\t[Photo]\n');
  assert.equal(r.title, 'Cat Team');
  assert.deepEqual(r.messages.map(m => [m.sent_at, m.kind]), [
    ['2026-12-01T13:05:00+08:00', 'text'], ['2026-12-01T00:10:00+08:00', 'media'],
  ]);
});
