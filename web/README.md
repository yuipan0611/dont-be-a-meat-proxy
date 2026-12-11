# nekonode 架構白板

登入後從 nekonode 的「架構白板」開啟 `/architecture`。同一套 React Flow 白板可探索本 repo、各組專案或匯出的靜態網站。左側目錄可展開總覽、服務、模組、函式、原始碼與流程教學。

## 開發及本機預覽

需要 Node.js 22 以上版本與 npm。Python 3 提供 Python AST 擷取。

```sh
npm ci --prefix web --ignore-scripts
DEMO_PORT=8084 npm run demo --prefix web
npm test --prefix web
```

demo 只綁 loopback，使用真實來源快照與標有示範的工作紀錄。各組工作台使用專用資料庫角色和固定的資料來源。啟用 GitHub 或 Google 後，登入頁會與 Discord 一起列出這些選項。部署及驗收見 [L-10 部署手冊](../docs/ops/runbook-L10-oauth.md)。

```sh
# 開發 checkout 可直接預覽另一個 repo
node web/scripts/map-cli.mjs "../my-team-repo" --out "./hub-map-site" --serve

# 支援 map 的 P-7 發行包提供同一個指令
hub map "../my-team-repo" --out "./hub-map-site" --serve
```

## 專案資料與維護

- 根目錄的 `hub-map.yaml` 提供本專案的服務名稱、流程、來源註記與白板分區座標。各組可提供自己的同名檔案。未設定時，掃描器依目錄與 README 產生總覽並自動排版。 [專案架構配置](../hub-map.yaml)
- `scripts/scan-architecture.mjs` 讀取 Git 已追蹤檔案，沒有 Git 的建置環境使用一般檔案走訪。檔案上限與排除定義於 `map-files.mjs`，註記讀取與白板標註在 `map-notes.mjs`。掃描不執行目標專案程式。
- `public/board.jsx`、`public/explorer.js` 和 `public/pages.js` 共用白板互動、目錄及原碼檢視。建置產物位於 `.generated/`。
- 各頁的瀏覽器腳本（首頁、登入導覽、小組、聊天、工作台、For Agents、Git 白板外框）寫成 `public/<名稱>.ts`。`scripts/build-ui.mjs` 用 esbuild 逐檔去掉型別、不打包，輸出到 `.generated/ui/<名稱>.js`，網址仍是 `/<名稱>.js`。型別檢查設定在 `public/tsconfig.json`（暫時寬鬆）。`npm test` 會先建置。`web/architecture.json` 保留 L-09 的舊設定入口，白板內容來自掃描器與 YAML。
- `scripts/group-map.mjs` 依組別設定匯入 GitHub commit，本機產出帶 group 的唯讀快照。Hub 的架構 API 回傳中繼資料，原碼 endpoint 另檢查會員資格與該組白名單。靜態輸出包含允許的原碼，適用於本機預覽或已可公開的網站。

[同學三步教學、PM 啟用流程與驗證截圖](../docs/14-map-template.md)

## 操作、無障礙與授權

- 拖曳卡片可重排，拖曳空白處可平移，滾輪或雙指可縮放。點卡片開合說明，游標經過卡片會標示相關連線，卡片箭頭可深入下一頁。下方控制列可切換小地圖或全螢幕。離開全螢幕會保留畫面位置，按「還原排版」可重設當前頁。重整會重設探索白板的卡片位置。
- 用 ⌘K／Ctrl K 或搜尋按鈕開啟命令面板，以方向鍵、Enter 和 Esc 操作。網址 `/architecture#page=…` 可分享同一頁，未登入的成員可完成登入後接續。流程可播放、暫停與步進。減少動態效果偏好會停用過場、平滑移動與沿線光點。
- 卡片圖示採用 Lucide 和 Simple Icons。建置依實際引用套件彙整授權至 `/board-licenses.txt`。Inter 和 Geist Mono 由同源提供。 [白板設計](DESIGN.md)

## 設計草稿

從登入後的架構頁開啟「設計草稿」，第一次會複製當前圖的元件、分區及連線。可加元件、註解或分區、拖曳圓點接線、填寫名稱與連線標籤，並復原或重做。草稿存在該網站的 IndexedDB，依組別、成員、專案及頁面取回。儲存、匯入與匯出都在瀏覽器內完成。重整後可開啟先前的草稿。

使用 `.canvas` 匯出 JSON Canvas 或匯入編輯。選檔後會先顯示節點與連線數量，確認取代後可在當次編輯內復原。Obsidian 的檔案與網址節點會保留路徑或網址。使用 `.drawio` 匯出後，在 diagrams.net 以「File → Open From → Device」開啟可編輯圖檔。

### 用 draw.io 編輯（L-13）

草稿頂列的「用 draw.io 編輯」會在同一畫面開啟自架的 draw.io（`/drawio/`，v32.6.10，Apache-2.0）。編輯完按「儲存並退出」，修改會帶回草稿並存進 IndexedDB；按「退出」則不改變草稿。draw.io 只在按下按鈕時才載入，而且不連外部網站（`stealth=1`）。

- 本機開發：先跑 `node scripts/fetch-drawio.mjs`，它會下載固定版本並驗證 sha256，解壓到 `.generated/drawio/`（不進 git）。`npm run demo` 會自動使用這個目錄。
- 正式機：用 `HUB_DRAWIO_DIR` 指定目錄（compose 唯讀掛載 `/var/lib/neighbor-hub/drawio/current`）；沒有安裝時 `/drawio/` 回 404，按鈕會提示尚未安裝。
- `/drawio/*` 只給已登入的成員，並使用專屬的 CSP（只限本站，只能被本站嵌入）。
- 端對端測試：`node --test test/browser/l13.test.mjs`（需要 Chrome；沒裝 draw.io 時會略過）。
- 設計與後續建議：[docs/15-drawio-whiteboard.md](../docs/15-drawio-whiteboard.md)；部署與升級：[runbook-L13](../docs/ops/runbook-L13-drawio.md)。

## For Agents

`/for-agents`、`/for-agents.md` 與 `/llms.txt` 提供公開接入說明。具備 WebMCP 的瀏覽器在登入後的白板分頁可使用 `search_architecture`、`get_architecture_page` 和 `open_architecture_page`。每次有效呼叫都重新向同源 `/api/me` 檢查現任成員資格，工具可回傳快照中繼資料及更新當前分頁。原始碼由受保護的快照 API 提供。 [Chrome 測試及除錯方式](https://developer.chrome.com/docs/devtools/agents/webmcp-debugging)

## L-12 部署

沿用目前的環境檔和 Compose project，重建並重啟 web。更新實際組別的 Caddy `web.routes`，新增 `/for-agents`、`/for-agents.md`、`/for-agents.js`、`/llms.txt`、`/webmcp.js` 五條匹配路徑。保留該組既有的 web port、`skip_log` 規則及後方的 bearer 驗證。用 Caddy 服務使用者驗證完整配置後 reload。這次無資料庫 migration。 [現行部署步驟](../docs/ops/runbook-L10-oauth.md)

部署後以實際帳號登入並開啟「架構白板」，確認只顯示一列 nekonode 導覽。匿名可讀公開接入指南，`/architecture` 仍導向 `/login`，`/api/me` 與 `/api/architecture` 仍要求登入。核對既有 MCP 路徑的 bearer 驗證。

## Git 白板

在工作台開啟「架構白板 → Git 白板」，或直接開啟 `/git-boards/main`。兩個入口讀寫同一張團隊白板。可將獨立網址收藏在 Orca 分頁，隊友由自己的 DBMP 帳號登入。白板原始碼由 open-heptabase 維護，更新時在該專案執行 `node bin/install-dbmp.mjs PATH_TO_DBMP_WEB`。

Git 歷史由持有 `git:sync` 權限的本機工具上傳。設定 `GIT_BOARD_ORIGIN`、`GIT_BOARD_REPO_PATH` 與 `GIT_BOARD_TOKEN` 後執行 `node git-board/bin/git-board-sync.ts`。上傳包含提交摘要、作者、父節點、分支和 Git 標籤。倉庫來源離線後，工作台仍從 PostgreSQL 讀取上次快照。每次最多匯入 10,000 筆提交和 10 MiB 資料，初始顯示 200 筆。草案和討論只存於白板。

正式環境使用 DBMP 的 PostgreSQL 遷移與各組既有的資料庫登入身分。操作員可在可連線到 hub 資料庫的授權環境執行 `node scripts/grant-board-agent.mjs GROUP SPONSOR_MEMBER_UUID main AGENT_NAME read,write,reply NEW_TOKEN_FILE`，將新建的 0600 檔案交給指定代理。匯入工具可另配 `read,git:sync`。授權七日到期，停止贊助成員帳號或將該筆 `git_board.agent_grants.revoked_at` 設為 `now()` 即可撤銷；已連上的事件流最長 18 秒後重新認證。

本機 `npm run demo` 僅監聽 loopback，將示範白板保存在使用者的 `.local/share/open-heptabase/demo.sqlite`。可用 `GIT_BOARD_DEMO_FILE` 指定另一個獨立資料檔。

## Pawprint 小組與 Git 白板

[小組、邀請與 Agent](../docs/specs/pawprint-team-onboarding.md) 包含使用流程、資料邊界與驗收指令。正式啟用需依序套用 `20261209000000_pawprint_teams.sql` 與 `20261209000100_pawprint_database_connect.sql`，以專用登入角色 `hub_pawprint_workbench` 接上 PostgreSQL，將密碼檔掛在 `PAWPRINT_TEAMS_DB_PASSWORD_FILE`，再開啟環境變數 `PAWPRINT_TEAMS=1`。
