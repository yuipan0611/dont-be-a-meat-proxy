# L-11 工作票：網頁登入頁＋專案管理系統（不再只綁 Discord）

- 負責：PM-Emily｜提出：YUI（2026-11-19：「我不想只被 Discord 介面綁住」）｜狀態：派 Codex
- 上游：L-10 多種登入（`docs/07c-ticket-L10-multi-login.md`，已上線），Google OAuth 品牌已送審

## 背景
- L-10 只把 GitHub／Google 做成「另一個進網頁的入口」。專案管理的功能（問進度、建任務、決策確認、通知）還是只有 Discord 有。
- YUI 要網頁本身就是完整的專案管理介面。用 Discord、GitHub、Google 任何一種登入的成員，都能完成同樣的事。
- Discord 保留，但改成「多一個通知管道」，不再是必要條件。
- 這等於推翻 L-10 的「Discord 專屬功能」那一條：決策 #8 再更新為「所有專案管理功能在網頁都可用；Discord 是選用的通知管道」。

## 原則
- **同一份資料、同一套規則**：網頁和 Discord 操作的是同一個 Mail、同一個 Postgres。權限規則也一樣：決策確認者、組員資格、每日 LLM 額度、各組隔離。
- **抄 bot 現成邏輯**：把 `bot/src/` 裡的 `assistant.mjs`、`task.mjs`、`decisions.mjs`、`decision-mail.mjs`、`deliver.mjs`、`budget.mjs` 抽成 bot 和網頁共用的模組，做法照 L-10 抽 token 發放那樣。bot 行為不能變，bot 測試要全綠。
- **網頁不能繞過 R-04／R-05 的修正**：決策要等 Mail 收據確認才算成功，失敗時保留草稿、可以重試。

## 要做的功能
1. **登入頁 `/login`**
   - nekonode 品牌，三個登入按鈕（Discord、GitHub、Google），加上「有邀請連結？」的入口和隱私權政策連結。
   - 登入後進入「總覽」。沒登入的人看 `/` 會被導到 `/login`。Google 審查要的那段公開說明保留在 `/login`。
2. **總覽（Dashboard）**
   - 專案一句話、我的待辦。
   - 最近交接：顯示 #ID 和台北時間，點進去看原文。
   - 等我確認的決策、進行中的任務、其他組員的最近活動。
3. **任務**
   - 列表加篩選（todo／doing／blocked／done、指派給誰）。
   - 可以建立、指派、認領、改狀態。每次改動都寫回 Mail 成為一筆項目，讓 agent 開工時看得到。
   - 建立時「同步建 GitHub Issue」是選項：有 GitHub token 才開放；沒有就 fail-closed 並顯示原因，規則和 TC-19 一樣。
4. **決策**
   - 草稿 → 確認／拒絕／撤回，確認者規則和 Discord 一樣（S1 只有 owner；S2 規則先保留介面，由設定切換）。
   - 流程走同一條 `deliverDecision`。
   - 顯示確認者、時間、Mail ID。
5. **問專案助理（網頁版 `/status`）**
   - 一個問答框，走同一個 LLM gateway 和每日額度。
   - 回答只引用交接和決策，附上依據（#ID、台北時間），查不到就拒答。行為和 TC-17 一樣。
6. **通知中心**
   - 網頁內的未讀清單：新交接、等我確認的決策、指派給我的任務，可以標成已讀。
   - 在帳號設定可以選「也用 Discord 私訊通知」，只有綁了 Discord 才能開。
7. **帳號設定**：沿用 L-10（登入方式、裝置 token、邀請），整合進新的導覽。
8. **架構白板**：保留 v5 的工作台，放在導覽的其中一頁。

## 安全
- 所有寫入都只接受同一網站送出的 POST，每次請求都重新確認成員資格和組別，並限制次數。
- 稽核紀錄寫成「平台:編號」。
- 畫面和記錄檔不出現 token、邀請原碼、OAuth code。
- 各組隔離沿用 L-08。

## 驗證（TDD）
- 每個功能先寫失敗的測試，再實作。
- 共用模組抽出後，bot 測試完全不變而且全綠。
- 網頁 API 測試：沒登入 401、別組 401／403、非確認者確認決策會被拒、額度用完時不呼叫 LLM、決策在 Mail 失敗時保留草稿。
- 用 Playwright 跑完整流程：用 GitHub（假的 provider）登入 → 總覽 → 建任務 → 改狀態 → 問助理 → 確認決策 → 通知已讀。附電腦版和手機版截圖到 `docs/ui/l11-*.png`。
- 文件要更新：決策 #8（brief、PRD、SRS、SDS）、`docs/onboarding-S1.md`（同學可以只用網頁）、新增 `docs/ops/runbook-L11-web-pm.md`（部署步驟）。

## 限制
- 不碰 VPS、不 push、不用 `spikes/`、不動其他 worktree、不放任何真秘密。
- 部署由 PM 經 YUI 同意後執行。

## 追加（YUI 2026-11-19）：產品名稱改為 nekonode
- 所有**使用者看得到的名稱**從「Hub」改成「nekonode」，和網站設計一致。範圍包括：網頁標題、導覽、登入頁、總覽、通知文字、安裝程式提示、`hub doctor` 輸出、Discord bot 回覆文字、onboarding 文件。
- **內部識別不改**，避免影響已部署的系統：網域 `hub.nekonode.cloud`、Compose 服務名、資料庫、MCP 伺服器名 `hub`、環境變數、檔案路徑。
- CLI 新增 `nekonode` 指令，`hub` 保留成相容別名（`hub update` 等照常可用），安裝程式兩個都裝。
- Discord bot 的顯示名稱另外由 Codex 在 Developer Portal 改，不在這張票。
