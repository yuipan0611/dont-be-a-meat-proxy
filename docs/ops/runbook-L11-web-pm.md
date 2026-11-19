# 部署 nekonode 網頁專案管理

PM 於 YUI 同意維護時段後操作。沿用正式 L-10 的 OAuth Client ID、私密檔、回呼網址、組別 PostgreSQL login、裝置 spool 和 Caddy 網域。升級需要 **Postgres migration、web 和 bot 重建，以及 Caddy web 路由更新**。

## 準備

1. 在既有部署環境載入原本的非機密 Compose 設定。確認 office 首頁、Mail、validator、Postgres、TokenApplier 和 LLM gateway 正常。依 L-01 手冊完成 Postgres 備份並確認可讀。記下原 web、bot image ID、Caddy 路由的副本及共用服務的容器 ID 和啟動時間。
2. 檢出 PM 審查的 L-11 版本。以下指令在既有部署根目錄、以原本執行 Compose 的權限執行。DB login 及 spool 已由 L-10 建立。
3. 從現行 bot 的私密目錄複製組別 Mail writer 身分和內部 gateway key 到 web 專用目錄。web 使用同一個 gateway 的 bot client role，因此共用原配額，gateway 服務本身可維持原版本。只提供內部 client key，Groq 憑證仍由 gateway 專用容器保存。

```bash
set +x
L11_BOT_SECRETS="${HUB_BOT_SECRET_DIR:-/var/lib/neighbor-hub/private/bot}"
L11_WEB_SECRETS="${HUB_WEB_SECRET_DIR:-/var/lib/neighbor-hub/private/web}"
for name in hubbot.sender.json llm-gateway.key; do
  test -s "$L11_BOT_SECRETS/$name" || exit 1
  if [ -e "$L11_WEB_SECRETS/$name" ]; then
    cmp -s "$L11_BOT_SECRETS/$name" "$L11_WEB_SECRETS/$name" || exit 1
  else
    install -m 0400 -o "$HUB_WEB_UID" -g "$HUB_WEB_GID" \
      "$L11_BOT_SECRETS/$name" "$L11_WEB_SECRETS/$name"
  fi
  test "$(stat -c '%u:%g %a' "$L11_WEB_SECRETS/$name")" = "$HUB_WEB_UID:$HUB_WEB_GID 400" || exit 1
done
```

`hubbot.sender.json` 必須是此 Mail project 已註冊、能經 validator 寄信的身份。若舊部署未建立，依 L-09 使用既有組別 bootstrap 流程建立後再複製。組別的 GitHub Issue 寫入憑證是選配。啟用時將 repo 專用、具 Issues write 權限的憑證按上面的權限放在 web 私密目錄，設定 `HUB_WEB_GITHUB_TOKEN_FILE=/run/web/github.token`。該檔與 OAuth client secret 用途不同。S1 保持 `HUB_DECISION_POLICY=s1`。

## 上線順序

1. 套用 `20261125000000_l11_web_project_management.sql`。確認第一次 **APPLY**、再次 **SKIP**。沿用 L-10 已發放的 DB login，無需執行 `web-init`。

   ```bash
   ops/postgres migrate
   ops/postgres migrate
   ```

2. 使用**正式原有的** project 名稱、環境檔和 overlays。既有 L-09 部署的主服務清單如下，保留本機部署額外使用的 overrides 與覆蓋順序。

   ```bash
   l11_compose=(
     docker compose -p neighbor-hub
     -f deploy/compose.yaml
     -f deploy/hubclock/compose.hubclock.yaml
     -f deploy/bot/compose.bot.yaml
     -f deploy/memory-bridge/compose.bridge.yaml
     -f deploy/web/compose.web.yaml
     -f deploy/validator/compose.validator.yaml
     -f deploy/validator/compose.hubclock-validator.yaml
     -f deploy/l09/compose.launch.yaml
   )
   "${l11_compose[@]}" config --quiet
   "${l11_compose[@]}" build web bot
   "${l11_compose[@]}" up -d --no-deps web bot
   curl -fsS -o /dev/null http://127.0.0.1:8781/login
   curl -fsS -o /dev/null http://127.0.0.1:8781/privacy
   ```

   按正式安裝設定調整 loopback port。web 加入現有的 `llm_net` 外部網段，並經既有 Mail 網段的 validator 寫入。確認沒有新增公開 port，Mail、Postgres、HubClock、gateway 容器的 ID 和啟動時間仍相同。

3. 將 `deploy/web/caddy.routes` 套到該組的 web route import。保留該組現用 port、owner 和模式，保留 callback 與 invite URL 的 `skip_log` 排除條件。先用 caddy 服務使用者驗證完整 Caddyfile，再 reload。

   ```bash
   sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   sudo systemctl reload caddy
   ```

4. 核對公開的 `/` 回 302 且 Location 是 `/login`，`/login`、`/privacy` 與兩個品牌 SVG 回 200，未登入的 `/api/pm/dashboard` 回 401。原 MCP 授權檢查、office 網站與 OAuth 路徑維持正常。
5. 若本次也發布 CLI，使用既有 [P-7 release 流程](runbook-P7-client-release.md) 的版本、雜湊與安裝器發佈。從乾淨安裝驗證 `nekonode doctor` 與 `hub doctor`，舊客戶端驗證 `hub update`、`hub doctor` 後出現 `nekonode`。

## 正式驗收

- 用核准的測試組邀請經 GitHub 或 Google 登入。查看總覽、交接原文、白板與帳號設定。可只用網頁完成建任務、指派、改狀態，以及通知標已讀。
- 用同組一般成員驗證決策確認被拒，組長確認後核對處理者、台北時間、草稿 ID 和寫回 Mail ID。若 Mail 暫時失敗，草稿會保留原操作供重試。
- 助理回答需帶同組交接或決策的 #ID 和時間。使用測試組或維護時段驗證額度耗盡時 gateway 不叫上游模型，並恢復正常額度設定。
- GitHub 寫入憑證缺省時選項停用。若部署有提供，再由 PM 用測試 repo 驗證 Issue 與 Mail 各一筆。若 GitHub 回應不明，保持現有任務操作，核對 repo 是否已有 Issue；確認後由 DB 管理者在維護時段處理該組的待處理操作，再重試 Mail。
- Discord 選配。既有連結沿用原收訊行為；網頁新綁定預設關閉。開啟後測試指定給本人任務的私訊，關閉後驗證 web 通知仍可取得。
- 如要變更 OAuth／Discord 平台公開品牌圖，使用 [120 px Google 圖與 512 px Discord 圖](../../web/public/brand/README.md)，上傳及審查依 PM／YUI 流程執行。

回退時用原 image 只重建 web 和 bot，還原原 Caddy web route 並 validate／reload。保留已套 migration、任務紀錄、已保存的 Mail 和決策收據。OAuth state 與 session 存於 web 程序，重建後需重新登入。
