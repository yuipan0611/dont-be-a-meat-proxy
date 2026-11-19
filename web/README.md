# Hub 架構白板

同一套 v5 深色工作台可探索本 repo 或任一組專案。React Flow 管理無限白板，頁面樹管理總覽、服務、模組、函式與原碼。介面保留桌面三欄、手機抽屜、白板拖曳與縮放、⌘K／Ctrl K 和流程播放。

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

- 根目錄的 [hub-map.yaml](../hub-map.yaml) 提供本專案沿用的服務名稱、流程、overview 內容與來源註記。各組可用同名選填檔案，自動掃描也可由目錄與 README 產生總覽。
- `scripts/scan-architecture.mjs` 讀取 Git 已追蹤檔案，沒有 Git 的建置環境使用一般檔案走訪。檔案上限與排除定義於 `map-files.mjs`，註記讀取與白板標註在 `map-notes.mjs`。掃描不執行目標專案程式。
- `public/board.jsx`、`public/explorer.js` 和 `public/pages.js` 共用白板互動、目錄及原碼檢視。建置產物位於 `.generated/`。`web/architecture.json` 保留 L-09 的舊設定入口，白板內容來自掃描器與 YAML。
- `scripts/group-map.mjs` 依組別設定匯入 GitHub commit，本機產出帶 group 的唯讀快照。Hub 的架構 API 回傳中繼資料，原碼 endpoint 另檢查會員資格與該組白名單。靜態輸出包含允許的原碼，適用於本機預覽或已可公開的網站。

[同學三步教學、PM 啟用流程與驗證截圖](../docs/14-map-template.md)

## 操作、無障礙與授權

- 雙擊卡片或按「打開白板」深入。目錄支援方向鍵與 Enter，命令面板可用上下鍵、Enter 和 Escape。URL 可帶 `#page` 直接開啟某頁。畫布位置只在目前瀏覽器工作階段暫存。
- 流程可播放、暫停與逐步查看。若偏好減少動態效果，頁面過場、相機平滑移動和沿線光點會停用。
- React Flow attribution 保留。打包時將前端引用套件的授權彙整至 `board-licenses.txt`。Inter 和 Geist Mono 採同源自架，字型授權在 `public/fonts/`。 [v5 互動與設計](../docs/13-dark-tech-workbench.md) · [設計 tokens](../docs/ui/design-tokens.md)
