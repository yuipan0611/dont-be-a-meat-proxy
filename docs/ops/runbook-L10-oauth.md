# 部署 Hub 的多種登入與一次性邀請

PM 在 YUI 同意維護時段後執行。以下網址以正式組別的 `WEB_ORIGIN` 為例。每個部署實例使用自己的組別、憑證和 TokenApplier spool。

## 建立 OAuth 用戶端

1. 在 GitHub 個人設定開啟 **Developer settings → OAuth Apps → New OAuth App**。將首頁設為 `https://hub.nekonode.cloud/`，將 **Authorization callback URL** 設為 `https://hub.nekonode.cloud/auth/callback/github`。按 **Register application**，記下 Client ID，建立一個 Client secret。工作台以空 scope 取得登入帳號的公開資料。 [GitHub 建立 OAuth App 指南](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)
2. 在 Google Cloud Console 選擇專案。進入 **Google Auth Platform**，完成 **Branding**，將 **Audience** 設為 **External**。在 **Data Access** 選用 `openid`，按 **Clients → Create client → Web application**。將 `https://hub.nekonode.cloud/auth/callback/google` 新增為 **Authorized redirect URI**。建立後記下 Client ID 與 Client secret。`openid` 屬於基本身分 scope，無需送敏感權限審查。依主控台顯示完成品牌與發布設定。 [Google OIDC 文件](https://developers.google.com/identity/openid-connect/openid-connect) · [Google OAuth 發布狀態](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)
3. 保留 Discord 的 `https://hub.nekonode.cloud/auth/callback` 已註冊 URI 和 `identify` scope。工作台的 `/auth/login/discord` 與舊入口都使用這個回呼網址。

## 存放秘密並設定 Compose

在 Mac 用剪貼簿寫入私密暫存檔。每次只複製對應的 Client secret。將暫存檔用 `scp` 傳到 VPS 上 root 專用的暫存目錄，安裝後清除暫存檔及剪貼簿。Client ID 可填入 Compose 使用的非機密環境檔。使用工作環境已配置的 SSH 連線名稱。

```bash
umask 077
L10_LOCAL_SECRETS="$(mktemp -d -t l10-oauth)"
# 先複製 GitHub Client secret。
pbpaste > "$L10_LOCAL_SECRETS/github-client.secret"
test -s "$L10_LOCAL_SECRETS/github-client.secret"
# 再複製 Google Client secret。
pbpaste > "$L10_LOCAL_SECRETS/google-client.secret"
test -s "$L10_LOCAL_SECRETS/google-client.secret"
printf '' | pbcopy
```

在 VPS 使用既有部署的 Compose 環境。設定 `HUB_WEB_GITHUB_OAUTH_CLIENT_ID` 和 `HUB_WEB_GOOGLE_OAUTH_CLIENT_ID`。其中一項為空時，該平台入口會隱藏。原本讀 GitHub Issues 的 `HUB_WEB_GITHUB_TOKEN_FILE` 仍使用獨立憑證。

```bash
cd /opt/neighbor-hub
export HUB_WEB_SECRET_DIR="${HUB_WEB_SECRET_DIR:-/var/lib/neighbor-hub/private/web}"
L10_SPOOL="${HUB_TOKEN_SPOOL_DIR:-/var/lib/neighbor-hub/token-spool}"
# 沿用 TokenApplier spool 的 owner。現行 L-09 部署和 bot 通常同為 10002:10002。
test "$(stat -c '%u:%g %a' "$L10_SPOOL")" = "$HUB_WEB_UID:$HUB_WEB_GID 700"
for name in requests credentials receipts; do
  test "$(stat -c '%u:%g %a' "$L10_SPOOL/$name")" = "$HUB_WEB_UID:$HUB_WEB_GID 700" || exit 1
done
install -d -m 0700 -o "$HUB_WEB_UID" -g "$HUB_WEB_GID" "$HUB_WEB_SECRET_DIR"
# 設定 L10_STAGED_SECRETS 指向 scp 的 root-only 暫存目錄。
for name in github-client.secret google-client.secret; do
  install -m 0400 -o "$HUB_WEB_UID" -g "$HUB_WEB_GID" "$L10_STAGED_SECRETS/$name" "$HUB_WEB_SECRET_DIR/$name"
done
# 首次部署才建立 DB 密碼。沿用 mail-a.env 與 discord-client.secret。
if [ ! -e "$HUB_WEB_SECRET_DIR/hub-web.password" ]; then
  umask 077
  openssl rand -hex 32 > "$HUB_WEB_SECRET_DIR/hub-web.password"
  chown "$HUB_WEB_UID:$HUB_WEB_GID" "$HUB_WEB_SECRET_DIR/hub-web.password"
  chmod 0400 "$HUB_WEB_SECRET_DIR/hub-web.password"
fi
```

若 web 私密目錄仍有 `hub-app.password`，將它移到 web 掛載範圍外的 root 專用回退目錄。保留原 owner 和模式，以便回退舊版。讓 web 和 bot 各自只掛服務所需的私密檔，兩者共用同組的 `/spool`。TokenApplier 以 spool owner 驗證權限，請保持目錄 0700、spool 檔案 0600。

## 升級單一組別

1. 記下原 web 版本、Caddy web 路由和 Mail、HubClock、Postgres 容器的 ID 與 `StartedAt`。確認 office HTTP 200。依 [L-01 備份手冊](runbook-L01-postgres.md#4-納入既有每日備份) 驗證部署前的 Postgres 備份。換到 PM 審查的版本。
2. 跑下列指令。第十份 migration 是 `20261124000000_l10_member_identities.sql`。首次升級應顯示 APPLY，重跑顯示 SKIP。 `web-init` 輸出該組的 PostgreSQL 登入角色名稱，重跑保留原密碼。

	```bash
	ops/postgres migrate
	ops/postgres migrate
	ops/postgres web-init "$HUB_GROUP_ID"
	```

3. 使用現行 Compose project、部署環境檔和 overrides。只重建 web。以下是基本 web overlay 的指令。

	```bash
	docker compose -p neighbor-hub -f deploy/compose.yaml -f deploy/web/compose.web.yaml config --quiet
	docker compose -p neighbor-hub -f deploy/compose.yaml -f deploy/web/compose.web.yaml up -d --no-deps --build web
	curl -fsS -o /dev/null http://127.0.0.1:8781/
	```

4. 查看該組的 `hub-private/group-a/web.routes`。已有 `/invite/*` 導向 web 且邀請與 OAuth callback URL 不會寫入 access log 時，保留現行 Caddy 設定。否則使用 `deploy/web/caddy.routes` 更新該組的路由，保留實際 web port、既有 owner 和模式。以 caddy 服務使用者驗證完整 Caddyfile，成功才 `systemctl reload caddy`。 [Caddy access log 排除指令](https://caddyserver.com/docs/caddyfile/directives/log_skip)
5. 確認 office HTTP 200、原 Mail、HubClock、Postgres 的 ID 與 `StartedAt` 相符，以及匿名工作台 API、MCP 依舊各自拒絕未授權請求。若要停用 GitHub 和 Google 登入，清除兩個 Client ID 並只重建 web。只綁定這兩種登入方式的成員需等到恢復後才能登入。若需回退版本，還原原 web image、原 DB 憑證掛載及原 Caddy 路由。保留已套用 migration 和已兌換邀請的資料。OAuth state 和 session 保存在執行中的程序，重建後使用者需重新登入。

## 驗收

1. 用組長的 Discord 登入工作台，從 **帳號設定 → 管理邀請連結** 建立聯測邀請。預設有效 72 小時，可設 1 至 720 小時。用無痕視窗開啟連結，確認頁面顯示正確組別。
2. 用 GitHub 加入。從 **裝置 token** 領取一把 token 並按單行指令安裝。受邀者在安裝器的隱藏提示輸入 token，操作者驗證 readiness 及收件匣。測試重開邀請顯示失效。新的陌生帳號直接登入應回 403。每位成員每 10 分鐘最多發放 5 次、撤銷 15 次。
3. 在 **帳號設定** 綁定 Google。登出後用 Google 登入，核對同一位成員、原顯示名稱和同一把裝置 token ID。撤銷測試裝置 token，確認舊 token 回 401。
4. 用原 Discord 成員驗證登入、`/connect`、`/status`、私訊和決策按鈕。收據只記狀態、時間和 token ID。讓 token、邀請原碼、OAuth code、cookie 及完整 callback URL 留在使用流程內。
