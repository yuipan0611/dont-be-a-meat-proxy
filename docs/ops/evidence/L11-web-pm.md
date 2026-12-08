# L-11 本機驗收

## 結果

| 範圍 | 指令或條件 | 通過 | 失敗 | 跳過 |
| --- | --- | ---: | ---: | ---: |
| Web 單元、API 邊界和白板回歸 | `npm --prefix web test` | 46 | 0 | 0 |
| Web OAuth、RLS、任務、決策、通知及額度整合 | `npm --prefix web run test:integration`，真 Postgres、Mail、validator | 9 | 0 | 0 |
| Bot 單元及記憶體 store contract | `npm --prefix bot test`，原有 bot 測試原樣執行 | 80 | 0 | 0 |
| Bot Postgres store contract、R-05、TC-18、L-08 | `npm --prefix bot run test:integration`，外接專用 loopback Mail fixture | 18 | 0 | 0 |
| Postgres migrations、RLS、備份還原 | `node --test ops/test/postgres.integration.test.mjs` | 11 | 0 | 0 |
| Playwright 桌面及手機 | `L11_CHROME_CHANNEL=chrome npm --prefix web run test:browser` | 1 | 0 | 0 |
| L-09 部署配置及步驟回歸 | `python3 -m unittest discover -s ops/test -p 'test_l09*.py'` | 10 | 0 | 0 |
| CLI 安裝、相容別名、升級、回退 | `python3 ops/release/test/install_test.py`，另用 Linux PowerShell 測試容器跑相同案例 | 4 | 0 | 0 |

Playwright 使用真 Postgres、Agent Mail、validator 和 gateway。GitHub OAuth 與模型供應商使用合成 fixture。測試在瀏覽器完成 GitHub 登入、打開交接原文、建任務、更新狀態、詢問助理、確認草稿、標記已讀、切換 Discord 私訊及開啟 v5 白板。額度測試以兩次模型呼叫填滿共用 ledger，第三次請求回 429，模型呼叫計數維持 2。確認 Mail 失敗時草稿保留固定操作，並以同一鍵重試。另驗證任務 Mail 已寫入但回執遺失時，可由任務頁重試並取得同一 Mail ID。

Web 及 bot 容器映像均在本機建置。完整 Compose 設定通過 `config --quiet`。本機使用 Caddy 2.6.2 驗證新 web route，含 OAuth callback 與邀請路徑的原有 access log 排除規則。兩個 PNG 均通過 SHA-256 驗證。Git staged diff 通過 redacted gitleaks 掃描。

## 畫面及改名範圍

- [登入桌面](../../ui/l11-login-desktop.png)、[登入手機](../../ui/l11-login-mobile.png)、[隱私權政策](../../ui/l11-privacy-desktop.png)
- [總覽桌面](../../ui/l11-dashboard-desktop.png)、[總覽手機](../../ui/l11-dashboard-mobile.png)、[任務手機](../../ui/l11-tasks-mobile.png)
- [專案助理](../../ui/l11-assistant-desktop.png)、[決策](../../ui/l11-decisions-desktop.png)、[通知中心](../../ui/l11-notifications-desktop.png)
- 登入、隱私權、總覽、主導覽、帳號頁及白板使用 nekonode 名稱和原版品牌素材。通知、bot 文字、裝置提示、CLI 安裝與 doctor 輸出及組員接入文件使用新名稱。`hub` 保留 CLI 別名及 MCP 伺服器名稱。 [Google 120 px 與 Discord 512 px 圖檔及 SHA-256](../../../web/public/brand/README.md)

## 部署交接

PM 經 YUI 同意後複製 web 專用 Mail writer 與內部 gateway key，套用 `20261125000000_l11_web_project_management.sql`，重建 web 和 bot，更新該組 Caddy 路由並 validate／reload。登入 provider 的正式驗收、真 GitHub Issue 寫入、Discord 私訊、VPS 上線及發佈依 PM 與 YUI 流程進行。S1 維持組長確認，S2 確認人策略留待設定與驗收。 [部署手冊](../runbook-L11-web-pm.md)
