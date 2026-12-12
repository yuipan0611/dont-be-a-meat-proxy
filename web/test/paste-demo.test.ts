import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SAMPLE_CHAT, isEmpty, mask, organize, parseChat, withoutMentions } from '../ui/paste-demo/organize.ts';

test('the sample chat becomes a handoff card and pending decisions, chit-chat dropped', () => {
  const r = organize(SAMPLE_CHAT);
  assert.equal(r.messages, 18);
  assert.deepEqual(r.decisions.map(d => d.text), ['老師今天說期末簡報要從 15 分鐘縮成 10 分鐘', '題目名稱確定用「書蟲交換站」']);
  assert.deepEqual(r.tasks.map(t => [t.owners, t.due]), [[['阿哲'], '12/15 前'], [['Mia'], '週五前']]);
  assert.equal(r.progress.length, 1);
  assert.equal(r.meetings[0].due, '週四 19:00');
  // 「可以幫忙做簡報封面嗎？」被後面的分工回答了，不再算待決定。
  assert.deepEqual(r.choices.map(c => c.text), ['那 demo 要現場操作還是錄影片？', '報告要不要加競品比較？']);
  assert.deepEqual(r.questions, []);
  assert.ok(r.skipped >= 8);
});

test('parses LINE tabs, LINE copied with spaces, Discord headers and "name: text"', () => {
  const line = parseChat('2026/12/08（二）\n20:01\t小安\t第一句\n下午 8:02 阿哲 第二句');
  assert.deepEqual(line.lines.map(l => [l.speaker, l.body]), [['小安', '第一句'], ['阿哲', '第二句']]);
  const discord = parseChat('小安 — 今天 16:07\n@阿哲 明天前交初稿\n還有這行\n阿哲: 要用 React 還是 Vue？');
  assert.deepEqual(discord.lines.map(l => [l.speaker, l.body]), [['小安', '@阿哲 明天前交初稿'], ['小安', '還有這行'], ['阿哲', '要用 React 還是 Vue？']]);
  assert.equal(parseChat('x'.repeat(70_000)).truncated, true);
});

test('masks contact details and finds nothing in pure small talk', () => {
  assert.equal(mask('寄到 a.b@example.com 或打 0912-345-678'), '寄到 ［email］ 或打 ［電話］');
  assert.ok(isEmpty(organize('小安：哈哈\n阿哲：好喔\nMia：[貼圖]')));
});

test('the demo never talks to the network or stores the chat', async () => {
  for (const file of ['../ui/paste-demo/organize.ts', '../ui/paste-demo/PasteDemo.tsx', '../ui/paste-demo.tsx']) {
    const code = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB/, file);
  }
});


test('task text keeps what to do when the mention is followed by punctuation', () => {
  const [task] = organize('小安：@Mia，明天前交簡報初稿').tasks;
  assert.deepEqual([task.owners, task.due], [['Mia'], '明天前']);
  assert.equal(withoutMentions(task.text), '明天前交簡報初稿');
  assert.equal(withoutMentions('@阿哲 12/15 前把訪談整理成 3 頁'), '12/15 前把訪談整理成 3 頁');
  assert.equal(withoutMentions('請 @Mia、@阿哲 週五前交'), '請 週五前交');
});

test('timestamped "name：text" keeps the mention in the body, and colons in the text are not speakers', () => {
  assert.deepEqual(parseChat('16:07 小安：@Mia 明天前交簡報初稿').lines.map(l => [l.speaker, l.body]), [['小安', '@Mia 明天前交簡報初稿']]);
  assert.deepEqual(organize('16:07 小安：@Mia 明天前交簡報初稿').tasks.map(t => t.owners), [['Mia']]);
  assert.deepEqual(parseChat('16:07 小安 開會改成 10:00').lines.map(l => [l.speaker, l.body]), [['小安', '開會改成 10:00']]);
});

test('assignments that say 寫完/做完 are tasks, not progress', () => {
  for (const chat of ['小安：@Mia 明天前把簡報寫完', '小安：@Mia 週五前把簡報做完']) {
    const r = organize(chat);
    assert.deepEqual([r.tasks.length, r.progress.length], [1, 0], chat);
  }
  assert.equal(organize('Mia：我把簡報寫完了').progress.length, 1);
});

test('an assignment on the same subject does not settle an open either-or choice, a decision does', () => {
  const choice = '小安：簡報封面要用紅色還是藍色？\n';
  assert.equal(organize(choice + '小安：@Mia 週五前把簡報封面做好').choices.length, 1);
  assert.equal(organize(choice + '小安：簡報封面決定用藍色').choices.length, 0);
});

test('completion reports stay progress even with a mention or a date', () => {
  for (const chat of ['Mia：@小安 我把簡報做好了', 'Mia：我已經在週五前把簡報上傳了']) {
    const r = organize(chat);
    assert.deepEqual([r.tasks.length, r.progress.length], [0, 1], chat);
  }
});

test('a quoted multi-line LINE message stays one message with its mention', () => {
  const r = organize('16:07\t小安\t"@Mia\n明天前交簡報初稿"\n16:08\t阿哲\t收到');
  assert.equal(r.messages, 2);
  assert.deepEqual(r.tasks.map(t => [t.owners, t.text]), [[['Mia'], '@Mia 明天前交簡報初稿']]);
});

test('long pastes are flagged as truncated, short ones are not', () => {
  const many = Array.from({ length: 650 }, (_, i) => `阿哲：好喔${i}`).join('\n') + '\n小安：@Mia 明天前交簡報初稿';
  assert.equal(organize(many).truncated, true);
  assert.equal(organize(Array.from({ length: 600 }, () => '阿哲：好喔').join('\n')).truncated, false);
});

test('assignments mentioning a meeting or carrying a URL with ? are still tasks', () => {
  for (const chat of ['小安：@Mia 明天前整理會議紀錄', '小安：@Mia 明天前整理這份問卷 https://example.com/form?id=123']) {
    const r = organize(chat);
    assert.deepEqual([r.tasks.length, r.meetings.length, r.questions.length, r.choices.length], [1, 0, 0, 0], chat);
  }
});

test('not-yet-done is not progress, and choices without a question mark are still pending', () => {
  assert.equal(organize('Mia：簡報還沒寫完').progress.length, 0);
  assert.equal(organize('Mia：簡報尚未做完').progress.length, 0);
  assert.equal(organize('小安：報告要不要加競品比較').choices.length, 1);
  assert.equal(organize('小安：demo 要現場操作還是錄影片').choices.length, 1);
});
