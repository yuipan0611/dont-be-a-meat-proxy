# L-10 本機驗證

## RED → GREEN

先執行新測試，再補對應實作。測試以臨時 PostgreSQL 容器、測試用 OAuth 回應和合成 TokenApplier 收據執行。

| 測試 | RED | GREEN |
|---|---|---|
| `npm run test:integration --prefix web` 初版 6 項 | 基線：6 項進入測試環境初始化後，因缺 `hub_web` 角色失敗。加入 migration 後再次執行，6 項因缺少 `auth/store.mjs` 失敗。 | 6 項通過。覆蓋 GitHub／Google 邀請、重播／過期／撤銷、陌生帳號、帳號綁定與衝突、最後登入方式、移除／跨組 session、相同 email 與 Web 裝置稽核。 |
| `node --test ops/test/postgres.integration.test.mjs`，`web-init` | 呼叫 `ops/postgres web-init` 只回 usage，無法建專用 login。 | 11 項通過。專用 login 僅能連 `hub`，跨組查詢及讀取非授權表受限，重跑保留密碼。 |
| 邀請終態及已套用 token 的稽核失敗 | 已使用邀請可透過 SQL 清空使用欄位。套用後的稽核失敗時，裝置列仍為 `active`。 | 舊邀請的終態更新被擋。Web 送出取消申請，裝置進入 `revocation_pending`。回應不含 token。加入 Discord 邀請回歸後，Web 整合共 8 項全部通過。 |

## 回歸收據

| 驗證 | 結果 |
|---|---|
| `npm run build --prefix web`、`npm test --prefix web` | 建置成功，33 項通過。 |
| `npm run test:integration --prefix web` | 8 項通過。Google 測試以臨時 RSA 金鑰簽署 ID token，驗證 JWKS、audience、nonce 與 PKCE。GitHub 驗證數字 ID、空 scope 和 PKCE。 |
| `npm test --prefix bot` | 80 項通過。既有 unit test 維持原樣。3 個平台和 3 種 Agent 數量的舊版回覆，共 9 筆逐字比對一致。 |
| Bot 整合，`npm run test:integration --prefix bot` | 18 項通過，無跳過。使用 `MAIL_TEST_URL` 和 `MAIL_TEST_ENV_FILE` 指向由 `deploy/compose.yaml` 建立的獨立 loopback Mail。含 PostgreSQL store contract 10 項、TC-18 真 Mail 通知和 R-05 真 Mail 決策。原整合測試只更新 RLS 表數量 14 → 16 的斷言。 |
| `node --test ops/test/postgres.integration.test.mjs` | 11 項通過，10 份 migration 首跑 APPLY、重跑 SKIP。驗證 checksum、失敗回滾、15 項既有 RLS SQL 斷言及備份還原。 |
| `npm test --prefix client` | 46 項通過。 |
| Web 與 Bot Dockerfile | 兩個映像均本機建置成功。 |
| 真 Caddy 2.11.9，臨時 loopback | 驗證 route import，邀請及新舊 callback 轉送 Web，匿名 MCP 401。開啟 access log 後，邀請原碼及 callback code 都未出現在日誌。 |
| Chromium 390 px | 以原生表單提交邀請，確認同源 Origin 與 OAuth redirect。模擬回呼後開啟帳號設定及發放裝置表單。發放結果頁 `clientWidth` 和 `scrollWidth` 同為 390 像素。 |
| `bash ops/test/l09-dry-run.sh` | 本機隔離的七步演練通過。第 10 份 migration、Web 專用登入、Web 啟動及 Caddy 驗證均完成。故意破壞 Caddy 設定和重播已完成步驟皆如預期遭拒。 |
| `git diff --check` | 乾淨。 |

正式 GitHub、Google、Discord OAuth、VPS「office 200」與實體裝置安裝由 PM／YUI 驗收。部署步驟見 [L-10 部署手冊](../runbook-L10-oauth.md)。
