# TC-19｜/task 缺 GitHub token 必須 fail-closed

狀態：**negative pending；真 GitHub 正向 pending**。缺 token 不會算整項通過。

## 前置

依 [共用設定](../../../../ops/acceptance/README.md) 準備部署中的 bot、owner／另一位 member。本輪部署尚無 GitHub token；腳本只檢查有無非空 credential 檔／env 是否有設定，不讀 credential 內容。若已有 credential，本輪「無 token 部署」判定不通過，先由 PM 決定獨立測試部署，腳本不移除真 token。`/task title` 在 Discord 必填，空字串可能被客戶端阻擋；空白標題可用以測服務端必填。

## YUI 必須親手做

- 🟡 Discord `/task title:TC19 測試任務`，按確認，核對 E-GITHUB 與缺 token 原因，沒有成功編號／連結；記 `realDiscordGithubError`。
- 🟡 用空白字元作 title，確認被要求必填；記 `discordEmptyTitle`。
- 🟡 再建立草稿並按取消，確認取消回覆；記 `discordCancel`。
- 🟡 若核准的真互動測試入口能讓另一成員操作原 action，確認被拒且原草稿仍可用才記 `discordStranger`；現行提示為 ephemeral，另一帳號看不到按鈕時，此觀察保留 pending，不能聲稱已完成真 Discord 的跨使用者按鈕測試（服務層由腳本驗）。
- 🟡 原發起人快速連按確認，確認第二次顯示已處理／過期且仍未建立；記 `discordDoubleClick`。

## 腳本自動做

```sh
node ops/acceptance/tc-19.mjs --config /private/acceptance/s1.json --live --step negative
node ops/acceptance/tc-19.mjs --config /private/acceptance/s1.json --verify --observations /private/acceptance/observations.json
```

在已部署 bot 容器內載入正式 `createTaskService`／`createGitHubClient`，credential resolver **明示回 null**，network／Hub write／created audit 都設 tripwire；核對 E-GITHUB、networkCalls=0、hubWrites=0、createdAudit=0，並自動測空標題／取消／非發起人／連點。另查本輪 DB created audit 與 Mail 的 TC19 task 搜尋，確認沒有已保存 task（只留 ID、不留內容），搜尋滿 100 筆而可能截斷時保持 pending；保留 notification 快照。這個 isolated service 呼叫不偽裝 Discord interaction，也不宣稱僅靠 DB 就能知道 GitHub Issue 數量；零 networkCalls 才是 isolated negative 沒建 Issue 的可觀察證據，真 Discord 行為由上列觀察佐證。

## 通過條件與 pending

「缺 token fail-closed」子項須通過所有 tripwire、部署 credential absent 與真 Discord 拒絕觀察，且不能報成功。**真 API 正向始終 pending，整體 exit 2**；token 到位後另補真 GitHub Issue URL、唯一 Hub task 的 Mail ID、兩者相同 URL／內容，以及重複互動不增第二個 Issue／Hub item 的證據。不得把 service 假資料／缺 token 的拒絕算成正向驗收，也不由本工具偷偷讀 token 建真 Issue。
