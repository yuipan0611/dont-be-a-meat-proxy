# L-10 工作票：多種登入方式（Discord＋GitHub＋Google）與邀請連結

- 負責：PM-Emily｜核准：YUI（2026-11-19，「提案通過」）｜狀態：已核准，派 Codex

# 計畫：L-10 多種登入方式（Discord＋GitHub＋Google）與邀請連結

## 背景
- 現在網頁工作台只能用 Discord 登入。YUI 希望工程師班的同學也能用 GitHub 或 Google（Gmail）登入，因為工程師平常協作就用這些。
- YUI 先和 Gemini 討論了一個做法：把「使用者主表」和「登入方式表」拆開，再做帳號綁定。YUI 問這個做法合不合理，合理的話就加進程式。
- YUI 的選擇：
  - **A**：GitHub／Google 是另一個進網頁的方式。
    - 新同學用**一次性邀請連結**加入。
    - 不用 Discord 也能在網頁上拿裝置 token。
    - 只有 Discord 才有的功能（私訊通知、`/status`、決策按鈕）還是要綁 Discord。
  - GitHub 和 Google **兩個都要**。

### 對 Gemini 方案的評估：合理，而且我們已經做了大約 7 成
- **我們的資料庫本來就把「這個人是誰」和「他怎麼登入」分開了：**
  - `members.id`（UUID）就是那個人。所有外鍵都指向它：`devices`、`decisions.confirmed_by`、`discord_notifications`、`discord_presence`。
  - Discord 身分放在另一張綁定表 `discord_links`，有部分唯一約束 `(guild_id, discord_user_id)` 和 `(guild_id, member_id)`。見 `supabase/migrations/20261117000100_hub_core_tables.sql:51-157`。
- **照 Gemini 保留的：**
  - 用「（登入平台, 該平台的使用者編號）」判斷是誰，**絕不用 email**。
  - 絕不因為 email 一樣就自動合併帳號。
  - 顯示名稱只在第一次寫入，之後換別的方式登入也不會蓋掉。
- **為了我們的系統而修改的地方（附原因）：**
  1. **不開放自己註冊。** Hub 只能靠邀請加入。不認識的 GitHub／Google 帳號登入時，回 403「需要邀請連結，或先登入後再綁定」，不會自動建帳號。這樣就不會出現 Gemini 說的第 3 種情況（變成兩個帳號，之後還要做「帳號合併」），那是整個方案最危險的部分。
  2. **不存 email，也不存平台的 access_token／refresh_token。** 我們只需要在登入那一刻知道「這是誰」。存那些 token 等於多了要保護的秘密，卻用不到。
  3. **登入身分按「組」分開。** 這和現在 `discord_links` 按伺服器分開的做法一樣，因為成員本來就分組（L-08 的隔離）。
  4. GitHub 用**數字 `id`**，不用使用者名稱，因為名稱可以改。Google 用 OIDC 的 **`sub`**。
  5. **Discord 繼續放在 `discord_links`。** bot、決策和 TokenApplier 都靠它，而且已經部署了。新的 GitHub／Google 放進一張新表，再用一個 SQL 檢視把兩邊合起來查。要不要之後把 Discord 也搬進新表，是另一件事，不是這次必做。

## 設計

### 1. 第 10 份資料庫更新：`supabase/migrations/20261124000000_l10_member_identities.sql`
- **`member_identities`（登入身分表）**
  - 欄位：`id uuid`、`member_id`、`group_id`（複合外鍵指向 `members(id, group_id)`，照 `…121_l08_group_boundaries.sql` 的做法）、`provider`（`github` 或 `google`）、`subject`（該平台的使用者編號）、`display_hint`（平台上的帳號名稱，只顯示給本人看）、`status`（啟用中／已解除）、`linked_via`（邀請／設定頁／管理員）、`linked_at`、`unlinked_at`。
  - 部分唯一約束：`(group_id, provider, subject)`，只限啟用中的資料。
  - 部分唯一約束：`(group_id, member_id, provider)`，只限啟用中的資料。
- **`member_invites`（邀請表）**
  - 欄位：`id`、`group_id`、`created_by`（建立邀請的成員）、`token_hash`（邀請碼的 SHA-256，原碼不存）、`display_name`、`role`（預設 `member`）、`expires_at`（預設 72 小時）、`used_at`、`used_by_member`、`revoked_at`。
  - 每個邀請只能用一次。
- **`member_logins`（檢視）**：把啟用中的 `discord_links`（平台記成 `discord`，編號是 `discord_user_id`）和啟用中的 `member_identities` 合起來，再接上啟用中的 `members`。
- **權限**：照 `…200_hub_rls_and_grants.sql`。網頁用的資料庫角色只能讀寫這兩張新表，加上它原本就能讀的。

### 2. 網頁登入改寫（`web/src/`）
- **新增 `web/src/auth/providers.mjs`**：每個登入平台各有一組 `authorizeUrl`、`exchange`、`identity()`。
  - `discord`：把現有程式搬過來，行為不變。
  - `github`：OAuth App，不要任何權限（只看公開資料），用 `id`。
  - `google`：OIDC，只要 `openid` 權限，用 PKCE，用 `sub`。
  - 三個平台都沿用現有的安全機制：一次性的 `state`（存雜湊）、5 分鐘有效、cookie 比對（`web/src/server.mjs:36-58`）。
- **網址路徑**
  - `/auth/login/:provider`：登入。
  - `/auth/callback/:provider`：登入回來的頁面。舊的 `/auth/callback` 繼續給 Discord 用。
  - `/auth/link/:provider`：綁定新的登入方式，要先登入。
  - `/auth/unlink/:provider`：解除綁定。只接受同一網站送出的 POST；如果這是最後一個登入方式就擋下來。
  - `/invite/:code`：邀請頁，顯示是哪一組，加上三個登入按鈕。登入回來後，在**同一個資料庫交易**裡完成三件事：建成員、建登入身分、把邀請標成已使用。
- **登入狀態（session）**
  - 存 `{memberId, groupId, provider, expires}`，不再存 `discordId`。
  - 每次請求都重新檢查：這個成員還在、屬於這一組、而且至少還有一個啟用中的登入方式。
  - 這取代 `web/src/data.mjs:62-65` 的 `data.member(discordId)`。Discord 也改成透過同一個檢視查。
- **新頁面**
  - 帳號設定：列出已綁定的登入方式，可以綁定或解除。
  - 建立邀請（只有組長能用）：產生的連結只顯示一次，可以設有效期限和對方的名字。
  - 取得裝置 token：見第 3 點。

### 3. 在網頁拿裝置 token（給不用 Discord 的人，取代 `/connect`）
- 把發 token 的邏輯從 `bot/src/connect.mjs:26-50` 和 `bot/src/store-pg.mjs:72-86` 抽出來，做成 bot 和網頁共用的模組。邏輯包括：`issueDevice`、送申請給 TokenApplier、失敗時轉成「待撤銷」。
  - bot 的行為不能變，bot 的資料層測試要維持全綠。
- 只接受同一網站送出的 POST，並限制次數。
- token 只顯示一次，旁邊附上一行安裝指令。文字和 P-7 之後 bot `/connect` 的回覆一樣。
- 網頁也可以撤銷 token。
- 網頁容器要加掛 bot 已經在用的 token 申請資料夾（`deploy/web/compose.web.yaml`）。

### 4. 稽核紀錄和 Discord 專屬功能
- `audit_log.actor_id` 寫成「平台:編號」，例如 `github:12345`。這個欄位本來就是自由文字，不用改資料表。
- 決策、私訊、`/status` 維持只走 Discord，完全不改。成員沒綁 Discord 時，網頁提示「綁定 Discord 才能收通知」。

### 5. 文件
- 把決策 #8 改成：「身分＝成員（members.id）；登入方式有 Discord、GitHub、Google；Discord 的功能要綁 Discord 才能用」。要改的地方：
  - `docs/01-brief.md:73,129`
  - `docs/02-prd.md:16`
  - `docs/03-srs.md` 的 SR-ID-06
  - `docs/05-sds.md:155,370`
  - `docs/08-data-layer-supabase.md`
- `docs/onboarding-S1.md`：加上「用邀請連結加入」的步驟。
- 新增部署手冊 `docs/ops/runbook-L10-oauth.md`：怎麼建 OAuth App、秘密放哪裡、怎麼部署。

## 執行步驟
1. 派給 Codex 當 **L-10**：從 master 開新工作區，用 TDD。限制照舊：不碰 VPS、不推 GitHub、不用 `spikes/`。
2. PM 檢查：
   - 重跑網頁、bot（含資料層合約測試）、Postgres 整合和資料庫更新的測試。
   - 看程式差異，確認安全：`state`／PKCE、沒存平台 token、邀請只能用一次、各組互相看不到。
3. 🟡 YUI 建 OAuth App（我會給一步一步的點選說明）：
   - **GitHub**：Settings → Developer settings → OAuth Apps。回呼網址填 `https://hub.nekonode.cloud/auth/callback/github`。
   - **Google Cloud**：建一個「網頁應用程式」類型的 OAuth 用戶端，回呼網址填 `…/auth/callback/google`。同意畫面選 External，權限只勾 `openid`，這樣不需要送 Google 審查。
   - 兩個 client secret 都用剪貼簿腳本存起來，做法跟之前存 Discord 的一樣。再由我用 scp 傳到 VPS 的 `private/web/`。
4. 部署（先問 YUI 什麼時候方便）：
   - 備份。
   - 用 `ops/postgres` 套用第 10 份資料庫更新。
   - 重建網頁容器，加掛新的秘密檔和 token 申請資料夾。
   - 先看 `hub-private/group-a/web.routes`。如果 `/invite/*` 還沒導到網頁，才需要重新載入 Caddy。
   - 不重啟 Mail 和 HubClock，office 要維持 200。
5. 之後用 `ops/publish` 更新 GitHub 公開版，推之前一樣先問 YUI。

## 驗證
- **自動測試（Codex 先跑，PM 再重跑一次）**
  - 用假的 GitHub／Google：透過邀請登入，剛好建出 1 個成員和 1 個登入身分。
  - 邀請重複使用、過期、已撤銷：都被拒絕。
  - 沒有邀請的陌生帳號：回 403，什麼都不建立。
  - 已登入時綁定新方式：掛在同一個 `members.id` 底下。要綁的帳號已經被別人綁走：回 409。
  - 解除最後一個登入方式：被擋下。
  - 成員被移除：下一次請求就回 401。拿 A 組的登入狀態去 B 組：回 401。
  - 不用 email 比對：兩個登入身分的 email 一樣，仍然是兩個不同的成員。
  - 在網頁拿 token：有送出申請，稽核紀錄寫成「平台:編號」。
  - bot 測試完全不動，維持全綠。
- **部署後實測**
  - YUI 建一個邀請連結。
  - 一位同學（或測試帳號）打開連結，用 GitHub 登入，在網頁拿到裝置 token，再跑一行安裝。Codex 可以用 RustDesk 操作 Windows，但 token 由 YUI 親手輸入。
  - 同一個人再綁定 Google，改用 Google 登入：是同一個成員，看到同一份資料。
  - YUI 用 Discord 登入照常可以用。
  - `/status` 和決策功能不受影響。
