# TC-18｜通知、15 秒與離線彙總

狀態：**pending，未連真 Discord／VPS**。

## 前置

[共用設定](../../../../ops/acceptance/README.md) 的 `to` 必須是已被 bot 監看的 Windows agent，`memberId` 是該收件者的 DB member UUID。bot 啟用 Presence／Server Members intents 與 `BOT_PRESENCE_DIGEST=1`，正常 tick=15 秒；Mac→Windows 的邏輯收件流程以固定 Mail fixture 執行，實體 Windows session 不必轉貼。測試期間不要從別處送訊息。每個 seed label 只能用一次。

## YUI 必須親手做

- 🟡 Discord 保持在線且允許 bot DM，腳本送 online fixture 後確認 DM 的類型／寄件者／摘要；記 `dmTypeSenderSummary`。
- 🟡 將 Discord 狀態設成離線，讓腳本送 held fixture 並擷取 held，確認當時沒有逐筆 DM。
- 🟡 回到在線並暫時關閉 bot 的私訊權限，讓腳本送 failed fixture 並擷取 failed，確認沒有公開頻道補送；記 `noPublicFallback`。
- 🟡 恢復 DM，回到在線，確認只收到一則合併 held＋failed 的彙總，沒有逐筆重播；記 `oneDigest`。

## 腳本自動做

依序在相應人工狀態下執行：

```sh
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --seed handoff --step online
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --step online
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --step negative
# YUI 已設離線：
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --seed handoff --step held
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --step held
# YUI 已在線且關 DM：
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --seed handoff --step failed
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --step failed
# YUI 恢復 DM：
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --step digest
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --live --step repeat
node ops/acceptance/tc-18.mjs --config /private/acceptance/s1.json --verify --observations /private/acceptance/observations.json
```

capture 自動等預期 outbox 狀態，最多 35 秒；`repeat` 自動多等兩個 bot tick 再比對。`negative` 自動送不存在的收件者，等兩 tick，核對 E-RCPT／Mail tail 不變／通知列不變。延遲用 DB `updated_at − mail_created_at`（從 Mail 保存開始，不是腳本讀到才開始），收據列出原始 UTC 時間供核算；不需要手動計時。

## 通過條件

online 每筆 sent、attempts=1、有 Discord message ID、延遲 0～15 秒；held 無 DM／attempts=0；failed 有確定失敗狀態／attempts=1；兩批都變 digested 且同一 Discord message ID，兩 tick 後記錄完全不變；負向未保存／未通知及三項人工觀察齊全。Discord 5xx／timeout 的 unknown 不可當作確定失敗或擅自重送。既有 bot 的 digest 失敗退避是 5 分鐘；恢復 DM 後若仍在退避，待退避到期再跑讀取 `digest`，不要重送 fixture。
