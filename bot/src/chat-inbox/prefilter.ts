// 聊天收件匣的規則預過濾：在花 AI 額度之前，先丟掉一定不是專案內容的訊息。
// 寧可多留：有 @提及、日期時間、任務或決定字眼、問句、連結的，一律留給 AI 判斷。
// 回傳 'keep' 或 'drop:<原因>'（存進 chat_messages.prefilter，之後可以拿組員的「略過」回饋來比對）。

export type Prefilter = 'keep' | `drop:${'system' | 'media' | 'smalltalk' | 'short'}`;

const KEEP = [
  /@\S/,                                                          // @提及
  /\d{1,2}\s*[/／月]\s*\d{1,2}/,                                    // 12/3、12月3
  /\d{1,2}\s*[:：]\s*\d{2}/,                                       // 14:00
  /(?:週|星期|禮拜)[一二三四五六日天]|今天|明天|後天|今晚|明晚|下週|下禮拜|下星期|月底|截止|deadline|之前|以前/i,
  /負責|交|繳|上傳|完成|處理|分工|分配|決定|確定|定案|改成|改為|開會|會議|討論|報告|簡報|進度|期限|投票|部署|合併|上線|測試|驗收|需求|規格|請大家|麻煩/,
  /https?:\/\//,
];
// 整句（去掉標點與表情後）只是這些的，是閒聊或附和。
const SMALLTALK = /^(?:哈+|呵+|嘿+|w+|xd+|lol|ㄏ+|ok|okay|好+[的喔哦啊耶唷囉]?|好喔+|收到|了解|瞭解|讚+|\+1|感謝|謝謝+|謝啦|多謝|thx|thanks?|ty|辛苦了?|早安|午安|晚安|掰+|bye|嗯+|恩+|喔+|哦+|噢+|對+|是的?|沒問題|真的假的|笑死|天啊|哇+|欸+|蛤+|好喔晚安|加了|加入了|有|在|來了|我也是)$/i;
const MEDIA = /^\[(?:照片|貼圖|影片|檔案|語音訊息|相簿|位置資訊|聯絡資訊|禮物|附件 \d+ 個|Photo|Sticker|Video|File)\]$/i;
const STRIP = /[\s\p{P}\p{S}\p{Emoji_Presentation}‍️~～]+/gu;

export interface PrefilterInput { kind: string; speaker: string; body: string }

export function prefilter(m: PrefilterInput): Prefilter {
  if (m.kind === 'system' || !m.speaker) return 'drop:system';
  const body = m.body.trim();
  if (m.kind === 'media' || MEDIA.test(body)) return 'drop:media';
  if (KEEP.some(re => re.test(body))) return 'keep';
  if (/[?？]/.test(body) && Array.from(body).length >= 6) return 'keep';
  const core = body.replace(STRIP, '');
  if (SMALLTALK.test(core)) return 'drop:smalltalk';
  // 中日韓字、英文字母、數字合計少於 4 個，太短不可能是專案內容。
  if ((core.match(/[\p{Script=Han}\p{L}\p{N}]/gu) ?? []).length < 4) return 'drop:short';
  return 'keep';
}
