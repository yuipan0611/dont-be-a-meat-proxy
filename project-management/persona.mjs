// persona.mjs — yui貓 voice for Discord notifications (persona v0.3: /mnt/project-files/bot/persona-yui-cat.md).
//
// Pure functions, no I/O and no LLM. This is the persona's fixed template path ("退回機制"): every
// notification still says who needs to do what in the first sentence, in plain language, without
// Mail ids, thread ids or system words. An LLM rewrite can sit on top of this later; when it fails
// or the budget is used up, this text is what goes out.

export const MOODS = ['proud', 'eager', 'worried', 'serious', 'focused', 'attentive', 'caring', 'playful', 'shy'];
/** @typedef {(typeof MOODS)[number]} Mood */

/** Persona rule: when several moods fit, the more serious one wins. */
/** @type {Mood[]} */
const PRIORITY = ['serious', 'focused', 'attentive', 'worried', 'caring'];
/** @param {Mood[]} candidates @returns {Mood} */
export function pickMood(candidates) {
  for (const m of PRIORITY) if (candidates.includes(m)) return m;
  return candidates[0] ?? 'playful';
}

/** Only these moods may end with a playful line (persona rule 5). */
/** @type {ReadonlySet<Mood>} */
export const PLAYFUL_OK = new Set(['proud', 'eager', 'playful', 'shy']);

const TPE_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', hour: 'numeric', hourCycle: 'h23' });
/** Taipei 23:00–05:00 counts as late night (persona `caring`). */
export function isLateNight(ms) {
  const h = Number(TPE_HOUR.format(new Date(ms)));
  return h >= 23 || h < 5;
}

/** One small cat action per mood. Picked by a seed so consecutive messages rarely repeat. */
/** @type {Record<Mood, string[]>} */
const LINES = {
  proud: ['（尾巴豎得好高）', '（繞著你的腳邊轉一圈）', '（得意地甩甩尾巴）'],
  eager: ['（把它叼過來放在你腳邊）喵。', '（豎起耳朵等你打開）', '（輕輕推到你面前）'],
  worried: ['不急，我在旁邊陪著。', '（坐在旁邊陪你看）', '有需要就叫我，我一直在。'],
  serious: ['卡住就叫我，我一直在。', '先別慌，我陪你一起看。'],
  focused: ['（耳朵豎起來）'],
  attentive: ['我在，先陪你一起看。', '（馬上靠過來）'],
  caring: ['現在很晚了，看完就去休息吧，我幫你顧著。', '剩下的明天再看也來得及，快去睡，我幫你顧著。'],
  playful: ['我試過用肉球按，按不下去，只好拜託你了。', '（用爪子撥了撥桌上的筆）', '（歪頭看著你）'],
  shy: ['（把臉埋進爪子）'],
};

export function catLine(mood, seed = 0) {
  const list = LINES[mood];
  return list[Math.abs(Math.trunc(seed)) % list.length];
}
