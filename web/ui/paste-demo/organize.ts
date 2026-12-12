// 首頁「貼上一段群組對話」示範：整段在訪客的瀏覽器裡跑，不上傳、不儲存、不呼叫 AI。
//
// 為什麼不用 AI：匿名訪客貼的是別人的真實對話，而且沒有額度上限可言。這裡只用規則：
// 先用聊天收件匣同一套預過濾（bot/src/chat-inbox/prefilter.ts）丟掉閒聊、貼圖、系統訊息，
// 再用關鍵字把留下的訊息分成「決定、任務、問題、進度、會議」，整理成一張交接卡和待決定清單。
// 正式小組裡的整理由 yui貓 用 AI 做（bot/src/chat-inbox/classify.ts），結果會比這裡細。

import { prefilter } from '../../../bot/src/chat-inbox/prefilter.ts';

export const MAX_INPUT_CHARS = 60_000;
export const MAX_LINES = 600;

export interface ChatLine { speaker: string; body: string; time: string | null }
export type DemoKind = 'decision' | 'task' | 'question' | 'choice' | 'progress' | 'meeting';
export interface DemoItem {
  kind: DemoKind;
  text: string;
  speaker: string;
  time: string | null;
  owners: string[];
  due: string | null;
}
export interface DemoResult {
  messages: number;
  skipped: number;
  decisions: DemoItem[];
  tasks: DemoItem[];
  progress: DemoItem[];
  meetings: DemoItem[];
  /** 有選項、要大家拍板的（「A 還是 B？」「要不要…」）。 */
  choices: DemoItem[];
  /** 其他還沒有人回的問題。 */
  questions: DemoItem[];
  truncated: boolean;
}

const TIME = String.raw`(?:(?:上午|下午|AM|PM)\s?)?\d{1,2}[:：]\d{2}(?:\s?[AaPp][Mm])?`;
// LINE 匯出／複製：「16:07<TAB>小安<TAB>內容」；複製到別處時 TAB 常變成空白。
const LINE_TAB = new RegExp(`^(${TIME})\\t([^\\t]*)\\t?(.*)$`);
const LINE_SPACE = new RegExp(`^(${TIME})\\s+([^\\s:：]{1,20})\\s+(.+)$`);
// 「[16:07] 小安: 內容」或「16:07 小安：內容」
// 發言者不含空白，免得「16:07 小安 改成 10:00」被當成發言者「小安 改成 10」。
const BRACKET = new RegExp(`^\\[?(${TIME})\\]?\\s*([^:：\\s]{1,20})\\s*[:：]\\s*(.+)$`);
// Discord 複製：「小安 — 今天 16:07」「小安 — 2026/12/10 16:07」，內容在下一行。
const DISCORD_HEAD = /^(.{1,32}?)\s+[—–-]\s+(?:今天|昨天|Today|Yesterday|\d{4}[/.-]\d{1,2}[/.-]\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})?\s*(?:(?:上午|下午)\s?)?(\d{1,2}:\d{2})(?:\s?[AaPp][Mm])?\s*$/;
// 「小安：內容」「小安: 內容」
const NAMED = /^([^:：\s]{1,16})\s*[:：]\s*(.+)$/;
const DATE_LINE = /^\d{4}[/.-]\d{1,2}[/.-]\d{1,2}(?:\s*[（(][^）)]*[）)]|\s*(?:星期|週)[一二三四五六日天])?\s*$/;
const NOISE_LINE = /^(?:\[LINE\].*|儲存日期[:：].*|Saved on:.*)$/i;
const BIDI = /[⁦-⁩‎‏‪-‮]/g;

const clean = (s: string) => s.replace(BIDI, '').trim();
/** LINE 把多行訊息包在雙引號裡；這一行是否結束了引號（結尾有奇數個 "，成對的 "" 是內文的引號）。 */
const closesQuote = (text: string, opening: boolean) => ((/"+$/.exec(opening ? text.slice(1) : text)?.[0].length ?? 0) % 2) === 1;
const unquote = (s: string) => s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s;

/** 把貼上的文字切成一則一則的訊息。認得 LINE 匯出／複製、Discord 複製和「名字：內容」，其餘每行當一則。 */
export function parseChat(input: string): { lines: ChatLine[]; truncated: boolean } {
  let truncated = input.length > MAX_INPUT_CHARS;
  const rows = input.slice(0, MAX_INPUT_CHARS).replace(/\r\n?/g, '\n').split('\n');
  const lines: ChatLine[] = [];
  let pendingSpeaker: { speaker: string; time: string } | null = null;
  let pendingUsed = false;
  let quoted: ChatLine | null = null;
  for (const raw of rows) {
    const row = raw.replace(BIDI, '').replace(/\s+$/, '');
    if (quoted) {
      // 引號裡的續行（空行也算）都屬於同一則訊息，直到引號結束。
      quoted.body += '\n' + row;
      if (closesQuote(row, false)) { quoted.body = unquote(clean(quoted.body)); quoted = null; }
      continue;
    }
    if (!row.trim()) continue;
    if (DATE_LINE.test(row.trim()) || NOISE_LINE.test(row.trim())) continue;
    if (lines.length >= MAX_LINES) { truncated = true; break; }
    const m = LINE_TAB.exec(row) ?? BRACKET.exec(row) ?? LINE_SPACE.exec(row);
    if (m) {
      pendingSpeaker = null;
      const body = clean(m[3]);
      const line = { time: clean(m[1]), speaker: clean(m[2]), body: unquote(body) };
      if (body.startsWith('"') && !closesQuote(body, true)) { line.body = body; quoted = line; }
      lines.push(line);
    } else {
      const head = DISCORD_HEAD.exec(row.trim());
      if (head) { pendingSpeaker = { speaker: clean(head[1]), time: head[2] }; pendingUsed = false; continue; }
      const named = NAMED.exec(row.trim());
      // Discord 的發言者標頭後面接內容；標頭後已經有一行內容、又出現「名字：內容」時，當成另一個人。
      if (pendingSpeaker && !(pendingUsed && named)) { lines.push({ ...pendingSpeaker, body: clean(row) }); pendingUsed = true; }
      else if (named && !/^https?$/i.test(named[1])) {
        pendingSpeaker = null;
        lines.push({ time: null, speaker: clean(named[1]), body: clean(named[2]) });
      }
      else if (lines.length && /^\s/.test(raw)) lines[lines.length - 1].body += '\n' + clean(row);
      else lines.push({ time: null, speaker: '', body: clean(row) });
    }
  }
  // 引號一直沒關上（貼到一半）：照原樣留著，只拿掉開頭的引號。
  if (quoted) quoted.body = clean(quoted.body).replace(/^"/, '');
  return { lines, truncated };
}

// 畫面上不需要 email、電話和長串數字（學號、卡號），先遮起來。
export function mask(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '［email］')
    .replace(/(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}/g, '［電話］')
    .replace(/\b\d{8,}\b/g, '［數字］');
}

const DUE = [
  /\d{1,2}\s*[/／月]\s*\d{1,2}\s*日?\s*(?:[（(][^）)]*[）)])?\s*(?:\d{1,2}[:：]\d{2})?\s*(?:前|以前|之前)?/,
  /(?:這|下)?(?:週|星期|禮拜)[一二三四五六日天]\s*(?:早上|中午|下午|晚上)?\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*點)?\s*(?:前|以前|之前)?/,
  /(?:今天|明天|後天|今晚|明晚|月底|下週|下禮拜)\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*點)?\s*(?:前|以前|之前)?/,
  /(?:截止|deadline)[^，。,.!！]{0,12}/i,
];
const findDue = (body: string) => {
  for (const re of DUE) { const m = re.exec(body); if (m) return m[0].trim(); }
  return null;
};
const MENTION = /@([^\s@,，。:：!！?？、]{1,20})/g;
const owners = (body: string) => [...new Set([...body.matchAll(MENTION)].map(m => m[1]).filter(n => !/^(?:all|所有人|everyone|here)$/i.test(n)))];
/** 拿掉 @提及 和緊跟的空白或標點，留下要做的事（「@Mia，明天前交初稿」→「明天前交初稿」）。 */
export const withoutMentions = (text: string) => text.replace(new RegExp(MENTION.source + String.raw`[\s,，、:：]*`, 'g'), '').trim();

const HAS_TIME = /\d{1,2}[:：]\d{2}|\d{1,2}\s*點|(?:週|星期|禮拜)[一二三四五六日天]|今天|明天|後天|今晚|明晚|\d{1,2}\s*[/／月]\s*\d{1,2}/;
const MEETING = /開會|會議|討論|集合|meeting|見面|碰面|約在|線上會|meet/i;
// 老師改規定、時間改了，也算大家要記得的決定。
const DECISION = /決定|確定|定案|就用|就這樣|拍板|改成|改為|縮成|延到|提前到|投票結果|最後選|敲定|統一用|就照|老師(?:說|要求|規定)/;
const CHOICE = /還是|要不要|選哪|哪一個|哪個比較|投票|A\s*還是\s*B|可以嗎|好不好|行不行/;
const PROGRESS = /做好了|完成了|已完成|上傳了|交了|交出去|弄好了|寫完|做完|搞定|已經(?:做|寫|放|傳|整理|完成|上傳|交)|放(?:在|到)?(?:雲端|記事本|drive|群組)|done/i;
const NOT_YET = /還沒|尚未|未完成|沒(?:有)?(?:寫|做|交|弄|傳)完?/;
// 完成式：動作後面接「了」，或寫了「已經／已」。
const DONE = /(?:好|完|交|傳|定|掉)了|已經|已(?:完成|上傳|交|做)|搞定|done/i;
const TASK = /負責|交|繳|做|整理|準備|寫|上傳|處理|麻煩|請|幫忙|記得|分工|分配/;
const QUESTION = /[?？]|誰要|怎麼辦|有人|嗎$/;

/** 一則留下來的訊息屬於哪一類。null = 留下但不放上交接卡（例如沒頭沒尾的一句話）。 */
export function kindOf(body: string): DemoKind | null {
  // 連結裡的 ? 不是問句。
  // 「要不要」「A 還是 B」不打問號也是在問。
  const asks = QUESTION.test(body.replace(/https?:\/\/\S+/g, '')) || /要不要|還是|選哪|哪一個/.test(body);
  // 「還沒寫完」「尚未完成」不是完成回報。
  const progress = PROGRESS.test(body) && !NOT_YET.test(body);
  // 點了名或寫了「…前」的是交辦（「@Mia 週五前把簡報做完」「@Mia 明天前整理會議紀錄」），
  // 但明說已經做完的（「做好了」「已經上傳」）就算點了名、寫了日期，仍是進度回報。
  const done = progress && DONE.test(body);
  const assigned = owners(body).length > 0 || /前$/.test(findDue(body) ?? '');
  const assignment = !asks && !done && assigned && (TASK.test(body) || PROGRESS.test(body));
  if (MEETING.test(body) && HAS_TIME.test(body) && !asks && !assignment) return 'meeting';
  if (DECISION.test(body) && !asks) return 'decision';
  if (asks && CHOICE.test(body)) return 'choice';
  if (asks) return 'question';
  if (assignment) return 'task';
  if (progress) return 'progress';
  if (TASK.test(body) && (owners(body).length || findDue(body))) return 'task';
  return null;
}

// 兩句話共用的中文雙字詞（或英數詞）數，拿來判斷後面的訊息是不是回答了前面的問題。
const grams = (s: string) => {
  const out = new Set<string>();
  const han = s.replace(/[^\p{Script=Han}]/gu, ' ').split(/\s+/);
  for (const run of han) for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  for (const w of s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) out.add(w);
  return out;
};
const STOP = new Set(['可以', '我們', '大家', '一下', '這個', '那個', '要不', '不要', '還是', '幫忙']);
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter(g => b.has(g) && !STOP.has(g)).length;

export function organize(input: string): DemoResult {
  const { lines, truncated } = parseChat(input);
  const result: DemoResult = { messages: lines.length, skipped: 0, decisions: [], tasks: [], progress: [], meetings: [], choices: [], questions: [], truncated };
  const open: { item: DemoItem; grams: Set<string>; list: DemoItem[] }[] = [];
  for (const line of lines) {
    const verdict = prefilter({ kind: 'text', speaker: line.speaker || '?', body: line.body });
    if (verdict !== 'keep') { result.skipped++; continue; }
    const kind = kindOf(line.body);
    if (!kind) { result.skipped++; continue; }
    const text = mask(line.body.replace(/\s+/g, ' '));
    const item: DemoItem = { kind, text, speaker: line.speaker, time: line.time, owners: owners(line.body), due: findDue(line.body) };
    const g = grams(line.body);
    if (kind === 'decision' || kind === 'task') {
      // 決定如果接著前面的問題或選項講，就當那件事已經有答案，從「待決定」拿掉。
      // 分工只回答一般的請託（「可以幫忙做封面嗎？」）；「紅色還是藍色？」這種選項要等有人決定。
      for (let i = open.length - 1; i >= 0; i--) {
        if (kind === 'task' && open[i].item.kind === 'choice') continue;
        if (overlap(open[i].grams, g) >= 2) { open[i].list.splice(open[i].list.indexOf(open[i].item), 1); open.splice(i, 1); }
      }
    }
    const list = { decision: result.decisions, task: result.tasks, progress: result.progress, meeting: result.meetings, choice: result.choices, question: result.questions }[kind];
    list.push(item);
    if (kind === 'choice' || kind === 'question') open.push({ item, grams: g, list });
  }
  return result;
}

export function isEmpty(r: DemoResult): boolean {
  return !(r.decisions.length + r.tasks.length + r.progress.length + r.meetings.length + r.choices.length + r.questions.length);
}

// 範例對話：虛構的期末專題小組，不含任何真實的人或聯絡方式。
export const SAMPLE_CHAT = `[LINE] 期末專題第3組的聊天記錄
儲存日期： 2026/12/08 21:00

2026/12/08（二）
20:01\t小安\t各位～期末專題進度來對一下
20:02\t阿哲\t哈哈好
20:02\t小安\t老師今天說期末簡報要從 15 分鐘縮成 10 分鐘
20:03\t阿哲\t[貼圖]
20:04\t小安\t@阿哲 12/15 前把使用者訪談整理成 3 頁
20:05\t阿哲\t收到
20:06\tMia\t我把 Figma 原型做好了，連結放記事本
20:07\t小安\t那 demo 要現場操作還是錄影片？
20:08\tMia\t我覺得錄影比較保險，但現場比較有感
20:09\t阿哲\t晚餐吃什麼 好餓
20:10\t小安\t題目名稱確定用「書蟲交換站」
20:11\tMia\t+1
20:12\t小安\t週四 19:00 在圖書館 3 樓討論室開會
20:13\t阿哲\t@Mia 可以幫忙做簡報封面嗎？
20:14\tMia\t好喔
20:15\t小安\t@Mia 週五前把簡報封面和配色做好
20:16\t阿哲\t笑死 我剛剛才看到群組
20:18\t阿哲\t報告要不要加競品比較？`;
