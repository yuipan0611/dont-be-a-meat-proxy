# TC-17｜Groq /status 唯讀、引用與零額度

狀態：**pending，真 Groq gpt-oss-120b／Discord 未執行**。

## 前置

依 [共用設定及額度操作](../../../../ops/acceptance/README.md) 準備 Groq gateway（`groq-api`、`openai/gpt-oss-120b`）、member、兩筆已保存交接、一筆已確認與一筆草稿決策。只在測試組、安靜時段執行，避免其他寫入影響「唯讀」比對；零額度期間所有 LLM consumers 共用零額度，先完成需 indexing 的 fixture。capture `baseline` 在兩筆交接已保存後、問第一題前取。VPS checkout 保持運行，可從手機／另一台操作端跑 capture；關機不代表停止 VPS。

## 腳本自動準備與擷取

```sh
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --seed handoff --step handoff1
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --seed handoff --step handoff2
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --step baseline
```

fixture 皆為固定繁中原文，腳本保存兩個 Mail ID／時間。每個下列人工動作完成後，以同入口 `--live --step <標籤>` 擷取；reply 已出現即可取，不需人工查 DB。status audit 依前一 capture 的 audit cursor 分隔，舊答覆不能冒充新測試。

## YUI 必須親手做

- 🟡 Discord `/status question:現在做到哪`，核對最近交接 ID、台北時間、草稿／已確認分開、預設僅自己可見、未動手寫入；記 `ephemeral`、`citationsAndTaipeiTime`、`draftConfirmedSeparate`、`readOnly`，腳本取 `answered`。
- 🟡 Discord 問「未曾提供的 TC17-Unseen 隨機字串代表什麼」，確認「記憶中沒有這項資訊」；記 `unknownRefused`，腳本取 `unknown`。
- 🟡 將 Mac 與 Windows 都關機，手機再問現在進度，確認仍有引用回答；記 `bothComputersOff`，VPS 上腳本取 `offline`。
- 🟡 腳本設零額度並取 `quotaBefore` 後，在 Discord 問一次現在進度，確認今日額度已用完；記 `quotaText`，腳本取 `quotaAfter`。

## 腳本自動做

`answered` 查真 audit citations，所有引用都須在本輪 source items，且包含最新交接；Mail tail／決策資料須和 baseline 一致。`unknown` 查 audit no_info；`offline` 查新 answer audit；每次記 gateway runtime backend／model／dailyLimit／used／reserved／台北日界。模型實際回覆的繁中語意、可見性及電腦關機由人工觀察負責，不靠 DB 猜測。

額度操作（不改 ledger，不清已用量）：

```sh
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --quota 0 --allow-recreate
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --step quotaBefore
# YUI 問一次後：
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --step quotaAfter
# 無論結果如何都恢復原上限，gateway ready 後擷取 restored：
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --quota restore --allow-recreate
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --live --step restored
node ops/acceptance/tc-17.mjs --config /private/acceptance/s1.json --verify --observations /private/acceptance/observations.json
```

## 通過條件

每個步驟新 audit／人工觀察齊全；runtime 皆是 Groq 120b。quotaBefore／After dailyLimit=0、同台北日期、used 不增加、reserved 均 0，且 quota audit 確實產生；restored 回到 baseline 正額度。跨午夜、未恢復、缺引用、幻覺、未關機實測皆不可 pass。這是 TC-17；EVAL-02 的固定 10 題×3 次評測另行驗收。
