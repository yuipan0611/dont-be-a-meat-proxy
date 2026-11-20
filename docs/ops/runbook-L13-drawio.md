# runbook L-13：部署與升級自架 draw.io

功能說明見 [docs/15-drawio-whiteboard.md](../15-drawio-whiteboard.md)。這次部署只動 web，不碰 Mail、HubClock、bot、資料庫。

## 版本
- draw.io **v32.6.10**（2026-11-04 發布），來源：<https://github.com/jgraph/drawio/releases>
- `draw.war` sha256：`a57b06b3b6a876a351dacfe65d027d9509319cd030e9bacf6ae04a034d66a38f`
- 版本號和雜湊只寫在 `web/scripts/fetch-drawio.mjs`，其他地方不要另外寫一份。
- 授權：Apache-2.0。全文在 `web/public/vendor/drawio-LICENSE.txt`，部署後也可以從 `/drawio/LICENSE.txt` 讀到。

## 首次部署（PM 在 VPS 以 root 執行，先取得 YUI 同意）
1. 備份：`cp -a /opt/neighbor-hub /root/neighbor-hub.pre-L13-$(date -u +%Y%m%dT%H%M%SZ)`，Caddy 的 `web.routes` 也備份一份。
2. 把審查過的版本交付到 `/opt/neighbor-hub`（照以往的 git archive 方式）。
3. 下載 draw.io 到主機。主機需要 Node 22 和 unzip，目前 VPS 都有。
   ```sh
   cd /opt/neighbor-hub/web
   node scripts/fetch-drawio.mjs /var/lib/neighbor-hub/drawio/v32.6.10
   ln -sfn /var/lib/neighbor-hub/drawio/v32.6.10 /var/lib/neighbor-hub/drawio/current
   chmod -R a+rX /var/lib/neighbor-hub/drawio
   ```
   預期輸出：`draw.io v32.6.10 已安裝到 …`。如果雜湊不符，腳本會停下來，不會安裝。
   - 不要把輸出接給 `| tail`：會蓋掉失敗的結束碼，`ln` 照樣執行，`current` 就會指向不存在的目錄。
   - 暫存資料夾建在目的地旁邊，不放 `/tmp`。正式機的 `/tmp` 在另一個磁碟，跨磁碟搬移會出現 EXDEV 錯誤（2026-11-20 首次部署時遇到，已修正）。
4. 重建 web（同 L-11／L-12 的方式，只重建 web）。`deploy/web/compose.web.yaml` 已經把 `/var/lib/neighbor-hub/drawio/current` 以唯讀方式掛到容器的 `/app/web/drawio-static`。
5. Caddy：把 `deploy/web/caddy.routes` 套到該組的 `hub-private/<group>/web.routes`（多了 `/drawio /drawio/*`）。
   - 正式機的 Caddy 是 2.6.2，要用 `skip_log`，不能用 `log_skip`，repo 裡的版本已經是正確的。
   - 先以 caddy 使用者跑 `caddy validate`，通過才 `systemctl reload caddy`；不通過就還原備份。
6. 驗收：
   - 沒登入時，`/drawio/index.html` → 401。
   - 登入後打開「架構白板 → 設計草稿 → 用 draw.io 編輯」，畫一個圖形，按「儲存並退出」，確認草稿多了這個元件。
   - office 200；`/api/overview` 沒登入時 401；Mail、HubClock、bot 的容器 ID 和啟動時間都沒變。

## 升級 draw.io
1. 在 <https://github.com/jgraph/drawio/releases> 挑一個**已發布兩週以上**的版本。
2. 下載它的 `draw.war`，算出 sha256，更新 `web/scripts/fetch-drawio.mjs` 裡的 `DRAWIO_VERSION` 和 `DRAWIO_SHA256`。
3. 本機跑 `node scripts/fetch-drawio.mjs`，再跑 `node --test test/browser/l13.test.mjs`（需要 Chrome），確認端對端測試全過。特別注意「儲存並退出」按鈕有沒有出現；draw.io 改版時可能會改到。
4. 部署時照首次部署第 3 步，裝到新的版本目錄，再把 `current` 改指向它。舊目錄先留著，出問題時把 `current` 指回舊版本、重啟 web 就能退回。

## 退回
- 只要把 `/var/lib/neighbor-hub/drawio/current` 指回舊版本（或移除），再重建或重啟 web 即可。
- draw.io 不在時，`/drawio/` 回 404，按鈕會提示「這個網站尚未安裝 draw.io 編輯器」，其他功能不受影響。
