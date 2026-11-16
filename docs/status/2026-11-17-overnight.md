# 夜間 PM 紀錄（2026-11-17，YUI 睡覺期間）

## PM 代為決定（工程層級，可推翻）

| 時間 | 事項 | 決定 | 理由 |
|---|---|---|---|
| 夜間 | 本機 Docker 沒開，T15／H-02／H-06 無法容器測試 | PM 執行 `open -a Docker` 啟動 Docker Desktop | 只影響本機、可逆；測試才能有真實證據 |
| 夜間 | H-02 Mail image：官方 v0.3.40 tag 的 commit（7d94ecf）≠ SDS／F-01b 固定的 a58b6d7，a58b6 沒有官方 image | 採官方 0.3.40 linux/amd64 image，鎖 digest `sha256:49a3c779…e0e1`；條件是本機以該 image 跑真 MCP、游標、E-RCPT、撤銷與 H-03 整合測試全過，並在 runbook 明列差異 | 自編 Linux image 要多花時間且需傳 image 檔；以實測取代來源一致性 |
| 夜間 | H-02：SDS 的 internal 網路擋住 host 上的系統 Caddy 連到 mail-a | 同意改一般 bridge，保留 127.0.0.1-only 發布、non-root、cap_drop、mem_limit；runbook 加外網連不到 mail port 的驗證 | 改用系統 Caddy 後的必要調整，不改 image 與 MCP 契約 |
| 夜間 | H-02：上游 Agent Mail 拒絕自訂名稱 HubClock（只接受自動產生的形容詞＋名詞） | HubClock 改為邏輯角色，register 時不指定名稱，實際名稱存 hubclock.sender.json；已通知 H-05 從此檔讀身分 | 依 SDS「以 register 回傳為準」，不改上游、不關驗證 |

## 夜間完成

- T15 Supabase 規格資料層：PM 獨立重跑 11/11 RLS 測試通過，併入 master（docs/08-data-layer-supabase.md）。待對齊（上線批次前）：SAD 加 hub-db-net、decisions 等表是否也搬進 hub、PG18→17 版本。
- H-05 已派給 Tom。
- H-06 備份／還原／到期刪除：PM 重跑演練通過，併入 master。部署時要等 H-02 定稿再對齊 VPS 資料路徑；PM 審查發現 runbook 沒寫 VPS 要先 `apt install sqlite3`（備份需要），H-02 定稿後與路徑一併請 agy-1 補。
- H-02 部署程式與手冊：PM 重跑本機驗收（官方 image 在 Mac 上跑真 MCP、TC-01 二十次 401、TC-05 重啟、TC-10 撤銷 Windows 不影響 Mac 與 office、TC-11、H-03 整合 8 項）通過，併入 master。有一次重啟後的時序 flaky，已請 Codex 補等待。HubClock 實際名稱：本機測試產生 PlumSparrow（VPS 上會另外產生）。
- H-06 已請 agy-1 對齊 H-02 的實際路徑（volume 名 neighbor-hub_mail_a_data）並補 sqlite3 前置。
- H-05 HubClock 計時：PM 重跑 31/31（含真 Mail 整合、24h／30 分鐘、重啟不重發），併入 master。Tom 在 Linux 容器實跑抓到兩個部署 bug 已修；對齊項已轉給 Codex（runbook 加 HubClock）、Ben（控制事件 cc HubClock）、agy-1（備份 HubClock 狀態）。
- SRS 的問答時限（FR-16、SR-MSG-09、SR-ERR-03）已由 PM 改成 YUI 已定的 24 小時。
- H-04：Ben 用量上限，停在 e0ed89f（PM 重跑單元 36/36）；整合與真 session 測試、README、Windows 步驟交給 Codex 在 H-02 小修後接手。
- H-06：路徑已對齊 H-02（8d1a5f0，演練通過）；剩 HubClock 目錄預設值 lifecycle→hubclock 與「還原後不重發」測試，已請 agy-1 修，尚未併入 master。
- 用量恢復後：H-02 readiness 修正＋HubClock 部署段（local-stack 連跑 3 次通過）、H-04 收尾、H-06 HubClock 目錄與「還原後不重發」測試，PM 重跑後全部併入 master。master 全套：client 45、hub-hook 36、hub-hook 整合 5、lifecycle 21、備份還原演練 1，全過；ops Python 測試 7 項 OK（沒有本機 caddy 時 1 項 skip；Codex 已修，dff2d59）。
- **MVP 程式面（H-01～H-07）全部完成**；剩 H-08 驗收，需要 YUI 在 VPS 部署並在 Mac＋Windows 實測。

- PM 先備好：`docs/delivery-MVP.md`（H-08 驗收紀錄表）、`docs/07b-tickets-launch-draft.md`（上線批次票草稿，MVP 驗收後才開 Gate）。

- H-04 真 Claude 雙 session 驗證（TC-02、TC-06、權限提示）派給 Codex：**被擋**。全域 `claude` 指令在 2026-11-17 06:20 變成 500 bytes 佔位檔（npm 更新時 postinstall 沒跑完，`which claude` 找不到）。修復屬全域安裝變更，PM 與 worker 都沒有代修。Codex 已完成 driver 修正，等 YUI 修好 CLI 後續跑。

- 最終合併後（master 4b43bd3），PM 在主目錄重跑完整 local-stack 驗收（`CADDY_BIN` 指向測試用 caddy）：12 項 PASS（TC-01／05／10／11、撤銷後重新發 token、HubClock 主實例與第二實例 standby、office 不受影響），H-03 整合 8／8，exit 0，沒有殘留容器。
- 真 session 驗證的替代方案也試算過：就算用本地安裝的 Claude CLI 繞過全域安裝，隔離 profile 仍需要 YUI 登入（Codex 實測 loggedIn=false），所以這三項確實只能等 YUI。

- 收尾核對（PM）：
  - TC-13 每方向 n=5 已完成（本機雙 hook、真 Mail）：來回 16.4～29.9 秒，全部 ≤60 秒（`docs/ops/evidence/H04-hook-integration.txt`）。
  - Windows 驗證步驟已寫好（`client/README.md`「YUI 的 Windows 驗證」），需 YUI 在實體 Windows 執行。
  - Claude CLI 已自行恢復（2.1.326），真 session 三項（TC-02、TC-06、權限提示）只差 YUI 登入。
  - H-06 HubClock 路徑在 master 核對：ops/backup、restore、purge 預設皆為 `/var/lib/neighbor-hub/hubclock`，systemd 範本一致；備份還原演練在 master 重跑通過（含 HubClock 還原後 ingested／resolved／sent 皆 0）。
  - 真 session 驗證的替代方案評估：e2e driver 用隔離的 claude-profile，需要登入憑證。唯一已登入的是 Orca profile；把它的憑證複製進測試 profile 等於代 YUI 搬動帳號憑證，PM 判斷未經授權不做。所以這三項確實只等 YUI 登入（或 YUI 授權使用 Orca profile）。
  - 不需登入的部分已檢查（CLI 恢復後）：driver 單元測試 OK、hub-up.mjs 語法 OK；用隔離 profile 執行 `claude --version` = 2.1.326 可用，`claude auth status` = loggedIn false。driver 唯一缺的是登入。
  - 所有 worker 閒置，沒有進行中的派工；所有成果已併入 master。

- **H-04 真 session 驗證完成（Ben 用量恢復後用自己的 session 跑）**：Mac 上兩個真 Claude Code session——TC-02 交接 4/4 檢查通過；TC-06 question 自動回答 5/5，問題 10.6～14.6 秒到達、發問者 24～36 秒看到答案；權限提示開著的 94.8 秒內訊息排隊，提示一回答 2.5 秒內處理。**PM 暫定的「60 秒」判準在 Mac 成立。** Ben 另外修了 5 個 bug（symlink 下 CLI 沒反應、auto mode 擋 send、交接被當成 action、answer cc HubClock 會產生假 action、同毫秒送出順序）。PM 在 master 合併後重跑 client＋hook 98/98、lifecycle 21、driver 單元 OK。
- 剩下（只能 YUI）：實體 Windows（步驟在 `docs/ops/H04-validation.md`）、離線與睡眠喚醒、真的 Mac↔Windows（H-08）、VPS 部署。
- 產品小問題（不急）：模型送出 `presented` 比畫面印出確認卡早約 4 秒，要不要收緊由 YUI 決定。

## 等 YUI 醒來決定

- ✅ 2026-11-17 YUI 同意 60 秒判準：閒置 ≤60 秒；AI 忙時「目前這一步結束後立即收到」。

1. 「60 秒內收到」判準：閒置 ≤60 秒；AI 忙時「目前這一步結束後立即收到」（建議同意；H-04 已先照此實作）。
2. VPS 重開機時段（有 5 個安全性更新待套用，會短暫中斷 office）。
0. ~~登入~~：已不需要，H-04 真 session 驗證已由 Ben 完成。（原文：**Claude CLI 已自己恢復**（06:23 自動更新完成，`claude --version` = 2.1.326），不用修。只差**登入**：一般 profile 目前 loggedIn=false。請在終端機跑一次 `claude` 登入（或告訴 PM 要讓 Codex 用哪個 profile），PM 再通知 Codex 續跑 TC-02、TC-06、權限提示三項真 session 驗證。
3. **照 `docs/ops/runbook-H02-deploy.md` 在 VPS 部署**：第 1 節先貼 `caddy version`、`cat /etc/caddy/Caddyfile`、Caddy 的 systemd User／ExecReload 給 PM，PM 確認後再做第 2～6 節。
