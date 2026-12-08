# P-7 本機驗證

基準為 `master` 快轉到 `104cad9`。TDD 首跑 `install_test.py` 因 `ops/release/build.mjs` 尚不存在而失敗；更新 TC-16 驗證後，舊 `/connect` 回覆也無法通過新欄位斷言。實作後兩組均通過。

## 安裝矩陣

各列實跑相同兩項測試，使用 loopback 假 Hub、暫存 HOME、PTY 及假 Claude。驗證一行 HTTP 安裝、Node 版本拒絕、可重現封包、archive 和逐檔 SHA-256 拒絕、更新／回滾、CLI 自檢、Hook 退出碼 2、卸載保留其他設定、Codex／Cursor 備用設定，以及 token 未出現在終端輸出或程序參數。假 Hub 在 401 回應內故意放入測試 token，驗證 doctor 不輸出回應本文。

| 環境 | 指令入口 | 結果 |
|---|---|---|
| macOS 27.2.1 arm64，Node 24.18.0 | POSIX sh，tar.gz | `Ran 2 tests in 5.752s`，`OK` |
| Docker Debian 12，Node 22.23.5 | POSIX sh，tar.gz | `Ran 2 tests in 2.577s`，`OK` |
| Docker Alpine 3.24.4，Node 22.23.5 | BusyBox sh，tar.gz | `Ran 2 tests in 5.014s`，`OK` |
| Docker Ubuntu 22.04 amd64，pwsh 7.4.6，Node 22.23.2 | 已下載的 Windows PowerShell 腳本，ZIP | `Ran 2 tests in 33.375s`，`OK` |

## 整合與回歸

- Caddy 2.11.9 Docker 驗證回 `Valid configuration`。實際路由測試 `Ran 1 test in 1.415s`、`OK`。GET 與 HEAD 回 200，POST 回 405，未列入公開清單的檔案回 404，MCP／memory／readiness 及正規化後的外部路徑落入測試的 401 fallback。
- 專案釘選的 Agent Mail 容器使用臨時裝置 token 和臨時註冊的 agent。`diagnose` 輸出 `✅ Hub readiness 200`、`✅ Hub inbox can be listed`。只用裝置憑證可以自檢。
- 本機真 Claude Code 的 `mcp add --scope project` 寫入測試專案，`.mcp.json` 保留 `${HUB_TOKEN}` 變數。自動矩陣用假 Claude 測設定合併和卸載。
- `node --test client/test/mail-client.test.mjs client/test/hub-hook.test.mjs ops/lifecycle/test/*.test.mjs` 回 `144 pass / 0 fail / 10 skipped`。跳過的既有整合測試需要單機 Mail binary。
- `npm test --prefix bot` 回 `80 pass / 0 fail`。`node --test bot/test/integration/pg-mail.test.mjs` 回 `16 pass / 0 fail / 1 skipped`，跳過項是需單機 Mail binary 的 TC-18。Postgres 實際驗證同組員同平台的 canonical 名稱繼承。
- `sh -n`、新增 JS 模組語法檢查、repo safety config strict validation、`git diff --check` 通過。
- PowerShell 7 的初次矩陣發現舊版 Git 轉呼叫外部 gzip 時不支援 `-0`。改由 Node 對 Git 產出的 tar 加上固定 gzip 標頭後，四個平台全數重跑。

## PM 上線交接

依 [發行 runbook](../runbook-P7-client-release.md) 建置 master、準備真實組別的公開名稱設定、發佈靜態檔、加入並驗證 Caddy 路由，再部署新版 Discord bot。PM 開放前要確認首次使用者的 canonical Agent 配發，並以 Windows 原生 PowerShell 5.1／7 驗證 NTFS ACL、PATH、Claude 信任和實際 `/connect` 流程。程式與測試皆在 P-7 worktree 與本機容器完成。
