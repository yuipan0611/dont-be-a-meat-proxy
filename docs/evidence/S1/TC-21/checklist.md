# TC-21｜Groq、MemoryBridge、Hindsight 原文與繁中

狀態：**pending，真 Groq gpt-oss-120b／VPS 未執行**。

## 前置

[共用設定](../../../../ops/acceptance/README.md) 的 Mail、bridge state、memory URL 都屬同一測試組，gateway 為 `groq-api`／`openai/gpt-oss-120b`，保有正額度。Mail fixture 先保存再由唯一 MemoryBridge indexing；成員沒有 Hindsight write tool。先完成本項，再做 TC-17 零額度。

## YUI 必須親手做

- 🟡 在 Discord `/status` 詢問本輪交接／決策的進度，確認回應繁體中文、引用正確原始項目；記 `traditionalChineseResponse`，附已遮罩參照。
- 🟡 核對 Groq 帳戶／PM 核定的每日費用 gate 與本輪非秘密計費證據，確定符合 0.50 USD/day 要求才記 `groqCostGate`；若目前僅有每日請求數上限，此項保持 null／pending。

## 腳本自動做

```sh
node ops/acceptance/tc-21.mjs --config /private/acceptance/s1.json --live --seed handoff --step handoff
node ops/acceptance/tc-21.mjs --config /private/acceptance/s1.json --live --seed decision --step decision
# bridge 完成本輪 indexing 後（同 ID 可重跑讀取，不能重送 fixture）：
node ops/acceptance/tc-21.mjs --config /private/acceptance/s1.json --live --step final
node ops/acceptance/tc-21.mjs --config /private/acceptance/s1.json --verify --observations /private/acceptance/observations.json
```

每個 fixture 約 1,500 字，包含繁中、換行、標點、emoji、完整連結。腳本取已保存 Mail envelope 的 **text**，核對預先固定 fixture SHA256；由 bridge record 的 `mail-<ID>`／status=indexed 對照 `get_document.original_text` 及 `recall(include_chunks=true)` 中**同 document_id** 的 chunk text SHA256，不把 extracted facts 當原文。每次保留部署 commit、Groq backend/model、daily request cap／已用量、文件 ID 與三方 hash；不輸出 Mail／DM／memory 原文或 provider key。

bridge 仍 pending/unknown/in_flight 或 memory 文件尚無，判 pending／收集失敗，不能寫通過。查證重跑 `--step final` 只讀同 ID，沒有 retain，也不重送 Mail；seed label 存在時腳本拒絕第二次 seed。若讀到 chunks 沒有 document_id，不能把別的 chunk 拼成「通過」，應確認部署 API 的版本／schema。

## 通過條件

handoff 與 decision 都走過 Mail→MemoryBridge→Hindsight 且 indexed；fixture／Mail／document／recall 原文字節 hash 完全一致，無繁簡轉換；Groq runtime 身分吻合，繁中語意與費用 gate 的人工證據齊全。當前 gateway 的 request-count cap **不等於** 0.50 USD/day cap；沒有費用證據則整體保持 pending，內容一致子項可獨立 pass。
