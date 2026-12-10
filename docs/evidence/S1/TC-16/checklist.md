# TC-16｜Discord /connect、撤銷與重發

狀態：**pending，未連真 Discord／VPS**。

## 前置

TC-14 gate 通過；依 [共用設定](../../../../ops/acceptance/README.md) 準備已連結 owner、非成員小帳號、正常 other 裝置，以及 helper receipt 目錄。`devices.old`、`other`、`fresh` 分別指向私密檔及非秘密 token ID；不要把 old 檔覆寫成 fresh。`since` 必須早於本輪核發／撤銷。正式帳號的設定不可貼到證據。

## YUI 必須親手做

- 🟡 在 Discord 打 `/connect platform:windows device:TC16-old`，確認只有本人能看見、顯示保存／刪除告知，將設定存入 Git 外 `devices.old.tokenFile` 並填其 token ID；記 `ephemeral`、`retentionNotice`。
- 🟡 用非成員小帳號打 `/connect`，確認拒絕且沒有設定行；記 `nonMemberRefused`。
- 🟡 用原帳號 `/revoke token_id:<old 的 ID>`，等回覆已撤銷，不能把「待撤銷」算完成。
- 🟡 再打 `/connect`，存至 fresh 私密檔並填新 ID，確認設定確實更新；記 `newConfig`。

## 腳本自動做

```sh
node ops/acceptance/tc-16.mjs --config /private/acceptance/s1.json --live --step final
node ops/acceptance/tc-16.mjs --config /private/acceptance/s1.json --verify --observations /private/acceptance/observations.json
```

腳本以各檔的 bearer 做 MCP initialize，記錄 old=401、other=200、fresh=200，不輸出回覆設定。查 `devices` 狀態、`discord.connect.denied`、`device.issue.applied`／`device.revoke.applied`，並按 request ID 讀 helper receipt，核對 applied／config_revision／revoke probe=401。不讀 spool credentials。TokenApplier reload 未確認、receipt 缺少即不能 pass。

## 通過條件

撤銷和新裝置的 DB ID／狀態吻合設定；issue/revoke audit 有同 request ID 的 applied receipt；old 401、另一台與 fresh 200；四項人工觀察有操作者、UTC 與完全遮罩參照。這個 TC 驗撤銷後的新 MCP request；同一既有 session 的撤銷回歸另見 TC-10，不能用新 handshake 假稱完成 TC-10。
