# TC-20｜決策草稿、owner 確認與 Mail 對照

狀態：**pending，未連真 Discord／VPS**。

## 前置

[共用設定](../../../../ops/acceptance/README.md) 準備已連結 owner（YUI）、**role=member** 的測試帳號，與能收到草稿通知的收件 agent。現行 S1 程式只有 owner 能確認／駁回，member 即使是成員也必須被拒；不能把「成員」一律解讀為可確認。將該 TC 的 `mail.to` 設為 owner 與 member 各自被監看的 agent，讓兩人各收到同一 draft ID 的通知按鈕；通知已到 Discord 後才擷取 draft。

## 腳本自動準備

```sh
node ops/acceptance/tc-20.mjs --config /private/acceptance/s1.json --live --seed decision --step draft
node ops/acceptance/tc-20.mjs --config /private/acceptance/s1.json --live --step draft
```

## YUI 必須親手做

- 🟡 確認 Discord 出現本輪 Mail ID 的草稿與確認按鈕，尚未轉正式；記 `draftNotification`。
- 🟡 用 role=member 的帳號按確認，確認只有本人可見的拒絕且仍為草稿；記 `memberRefused`，腳本取 `denied`。
- 🟡 用 YUI owner 按確認，核對顯示確認者、時間與草稿 ID，腳本取 `confirmed`。
- 🟡 快速連按確認以測重複互動；若按鈕已移除，記錄不能再次操作的畫面，不能聲稱第二次互動送達；記 `repeatRefused`，腳本取 `repeat`（服務端重複互動另有單元測試）。

## 腳本自動做

```sh
node ops/acceptance/tc-20.mjs --config /private/acceptance/s1.json --live --step denied
# owner 確認後：
node ops/acceptance/tc-20.mjs --config /private/acceptance/s1.json --live --step confirmed
# 重複操作後：
node ops/acceptance/tc-20.mjs --config /private/acceptance/s1.json --live --step repeat
node ops/acceptance/tc-20.mjs --config /private/acceptance/s1.json --verify --observations /private/acceptance/observations.json
```

核對指定 draft Mail ID、DB text SHA256／原 Mail text／固定 fixture 一致；member denied audit 且狀態不變；confirmed_by 對應 active owner 與確認 UTC；找回 linked `decision_status` Mail，核對 draft_mail_id／status／decided_at；重複操作後 DB 不變且只有一次 confirmed audit。Mail 原文只比 hash，不輸出內容。找不到或找到多筆 status Mail 都不通過，不因 bot 回覆成功而忽略同步失敗。

## 通過條件

draft→member 拒絕→owner confirmed→重複拒絕各階段資料齊全，ID、內容 hash、確認人與 Mail status 一致；所有人工觀察具參照。其餘「owner 駁回草稿」功能可另開新 run 重測，不拿已確認按鈕再次駁回假稱新流程。
