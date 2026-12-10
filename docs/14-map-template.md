# 用 Hub 架構白板看懂自己的 repo

打開總覽，雙擊任一服務進入模組，再開啟函式與原始碼。桌面左側顯示目錄，手機用「目錄」和「零件說明」打開抽屜。用 ⌘K／Ctrl K 搜尋，或選「流程教學」依序閱讀。

## 同學三步產生地圖

1. 準備 repo 的本機資料夾與 Node.js 22 以上版本（含 npm）。若要讀取 Python 函式，請安裝 Python 3。Git checkout 會使用已追蹤的檔案，新增的程式需先加入 Git 索引。
2. 產生草稿，並啟動本機預覽。已透過 `/connect` 設定 Hub 裝置的同學會看到摘要大小，可輸入 `y` 同意 Hub 共用 LLM 補寫繁中說明。用 `--yes` 可在命令列確認，用 `--offline` 可直接產生規則版。沒有裝置設定、未確認傳送或 gateway 未回傳有效草稿時，仍會產生規則版。

   ```sh
   hub map init "./我的專案" --out "./我的白板"
   ```

   規則版從 README、專案清單、靜態 import、HTTP 呼叫、Compose 相依與資料庫連線樣式推測架構。`.env.example` 只取鍵名，來源碼、README 原文、任意專案識別名稱及設定值留在本機。送往 Hub 的摘要限於掃描數量、服務類型、匿名的連線端點及少量常見檔名和函式名。

   打開 `hub-map.yaml` 檢查各欄的 `# 草稿：請確認`。若已有 `hub-map.yaml`，此次預覽會載入新寫出的 `hub-map.draft.yaml`。若兩份都已存在，請繼續編輯舊草稿，或移開後再生成。將核對後的內容合併到 `hub-map.yaml` 後，用下列命令更新預覽。兩個指令的 `--out` 預設為目前目錄下的 `hub-map-site`。終端會顯示本機網址，`Ctrl+C` 停止預覽。

   ```sh
   hub map "./我的專案" --out "./我的白板" --serve
   ```

   在開發 checkout 中，先在 Hub 專案執行 `npm ci --prefix web --ignore-scripts`，再用 `node web/scripts/map-cli.mjs` 代替 `hub map`。這個入口使用離線規則。安裝版會依發行包的鎖定版本準備 npm 依賴，可利用本機 npm 快取。
3. 開啟命令輸出的網址。要分享已可公開的地圖，可以把整份輸出目錄當作 GitHub Pages 的靜態網站，讓 `index.html` 位於發佈來源的頂層。輸出已包含分支發佈可用的 `.nojekyll`。GitHub Pages 上的讀者也能下載 `map.json` 內的原碼，發佈前請逐一確認地圖所含內容已有公開權限。 [GitHub Pages 發佈方式](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

### 選填的 hub-map.yaml

檔案放在小組 repo 根目錄。若只有 `description`，也可以直接產生地圖。沒有 YAML 時，工具使用 README、目錄和靜態 import；下面假設專案有 `app/` 與 `api/`。

```yaml
project: 課程查詢
description: 讓同學在手機上查課程與公告。
services:
  app:
    name: 手機與網頁介面
    description: 接收查詢條件並顯示結果。
  api:
    name: 課程 API
    description: 查詢符合條件的課程。
flows:
  - id: find-course
    name: 查一門課
    description: 從表單一路讀到課程資料。
    steps:
      - [app, 輸入課名, 介面收集搜尋字詞]
      - [api, 查詢課程, 查找符合字詞的資料]
hide:
  - internal/drafts
  - app/local-settings.ts
```

`hide` 使用相對根目錄的檔案或目錄路徑。服務 ID 預設為第一層目錄名，根目錄檔案歸入 `root`。流程步驟可填 `[服務ID, 步驟名, 說明, 協議或來源]`，後兩項選填。改完重跑同一個命令即可更新原先的輸出目錄。

### 掃描能顯示什麼

- JS／TS 含 React JSX／TSX，支援相對 import、常見 `@/` 與 extensionless 路徑。Python 用標準 AST，Go 與 Java 擷取具名宣告及可解析的 import。掃描器讀取語法，不執行各組原始碼、建置檔或 repo 依賴。
- 未辨識的副檔名保留檔案與目錄。超量或無法解析時，仍可開啟可用的項目。各語言的靜態依賴僅代表來源關係，流程是閱讀順序。掃描警告放在快照 `atlas.coverage.warnings`。
- 上限為 600 個檔案、20,000 個列舉項目、20 層路徑、單檔 128 KiB、共計 4 MiB 原始來源與 3,000 個符號。排除 `.git`、`node_modules`、`build`、`dist`、`vendor` 等、符號連結、`.env*` 及常見憑證路徑。原碼限允許的文字格式，另外略過含常見密鑰格式的檔案。掃描只能辨識已知格式，其他私有檔案請用 `hide` 排除。

## PM 為一組啟用 Hub 地圖

Hub 以 L-08 的同組 hostname、Compose project、Mail、憑證目錄與 loopback 站點為單位。每組實例只載入一份快照。Discord 登入與每個 `/api/` 請求都重新驗證有效成員、guild 與固定 group，原碼由同組白名單提供。 [L-08 組別隔離](ops/L08-group-isolation.md)

1. 確認 `GROUP_ID`、已授權的 GitHub `OWNER/REPO`、需展示的 ref 與該組獨立的快照路徑。公開 repo 可直接生成。私人 repo 由 PM 設定 `HUB_MAP_GITHUB_TOKEN_FILE`，指向該組限此 repo、`Contents: read` 的 fine-grained token 檔。token 檔只由執行者讀取，請勿放進 Git、YAML 或快照。 [GitHub archive API 與權限](https://docs.github.com/en/rest/repos/contents#download-a-repository-archive-tar)
2. 在 Hub checkout 執行。程式先將 ref 固定至 commit SHA，再擷取該版來源，不更新 repo 本身。省略 `--ref` 會用 GitHub 的預設分支。輸出父目錄需先建立，快照寫出後請用該組 web 的執行 UID／GID 配置唯讀存取。

   ```sh
   npm ci --prefix web --ignore-scripts

   node web/scripts/group-map.mjs \
     --group GROUP_ID --repo OWNER/REPO --ref main \
     --out "./private/GROUP_ID-map.json"
   ```

   私人庫在同一個命令前加上 `HUB_MAP_GITHUB_TOKEN_FILE="./private/GROUP_ID-github.token"`。下載在固定 GitHub hosts 間完成，token 只送 API host。壓縮與解壓後分別限 24 MiB 與 96 MiB，過大的 repo 可先選可供教學瀏覽的小型來源庫。
3. 在該組既有 Compose 設定中，把 `HUB_WEB_MAP_FILE` 指向該組快照的完整路徑。設定同一個 `HUB_GROUP_ID`、該組 Discord guild、`HUB_WEB_ORIGIN`、唯一 `HUB_WEB_PORT` 與獨立 `HUB_WEB_SECRET_DIR`。Compose 會依 group 設定 Mail project key。若該組工作總覽需讀取私人 GitHub Issues，另把該組最小權限的憑證以既有 `HUB_WEB_GITHUB_TOKEN_FILE` 配給 web。在該組 hostname 的 Caddy 路由轉送至該組 web port。 [既有網站 runbook](ops/runbook-UI-guide.md)
4. 重跑快照指令即可更新來源。核對 SHA 與模組筆數後，重新建立同組的 web 容器，例如在同組原本的 Compose 參數後使用 `up -d --no-deps --force-recreate web`，讓檔案 bind mount 取得新快照。確認自己組的成員能讀取架構和原碼，他組與撤銷資格的成員收到 401。退回前一版時換回備份的同組快照並重建該服務。

原本採用的 `web/architecture.json` 是 L-09 的相容設定，由 `hub-map.yaml` 提供實際白板資料。新增組使用上述有組別欄位的快照。個人用的靜態目錄和 Hub 私有快照有不同的存取方式，私人原碼請留在需要登入的 Hub。

### 啟用裝置端的 LLM 草稿

PM 可以在同組的記憶服務 Compose 命令中加上 `deploy/memory/compose.map-draft.yaml`，與既有 `compose.yaml` 及 `compose.groq.yaml` 一起使用。先準備同一把專用 gateway key 的兩份私有副本，分別放在既有秘密目錄下的 `bank-proxy/map-draft.key` 與 `llm-gateway/map-draft.key`，讓各自的容器 UID 可讀。重新建置並更新 `bank-proxy` 與 `llm-gateway`。沿用同組 Caddy 的 `/memory/*` 轉送，裝置端使用 `/memory/map-draft`，每次送出都檢查同組的裝置憑證。Gateway 沿用 Groq 的 `openai/gpt-oss-120b` 和原有的共用每日請求上限。

## P-11 草稿預覽比較

| Repo | 無 YAML | 規則草稿 |
| --- | --- | --- |
| Nextgram | [前](ui/template-draft-next-without.png) | [後](ui/template-draft-next-draft.png) |
| Flaskr | [前](ui/template-draft-python-without.png) | [後](ui/template-draft-python-draft.png) |
| Go helloserver | [前](ui/template-draft-go-without.png) | [後](ui/template-draft-go-draft.png) |
| Hub | [前](ui/template-draft-hub-without.png) | [後](ui/template-draft-hub-draft.png) |

比較使用下表的三個固定版本與 Hub 本機副本，規則草稿包含繁中服務說明和可追溯到來源的連線。Hub 草稿沿用既有 YAML 的掃描範圍，原 YAML 保留。 [瀏覽器紀錄](ui/evidence/template-draft-browser.json) · [測試輸出](ui/evidence/template-draft-tests.txt)

## 桌面與手機驗證

| Repo | 桌面 1600×1000 | 手機 390×844 |
| --- | --- | --- |
| Hub v5 基準 `dce6c00` | [桌面](ui/template-hub-v5-desktop.png) | [手機](ui/template-hub-v5-mobile.png) |
| Hub 使用 YAML | [桌面](ui/template-hub-desktop.png) | [手機](ui/template-hub-mobile.png) |
| [Nextgram](https://github.com/vercel/nextgram/tree/fd32f0fff874b06b57064bb5d134bd37b2c00371) | [桌面](ui/template-next-desktop.png) | [手機](ui/template-next-mobile.png) |
| [Flaskr](https://github.com/pallets/flask/tree/49943b5a94413a530761350f04e896f76e8d620e/examples/tutorial) | [桌面](ui/template-python-desktop.png) | [手機](ui/template-python-mobile.png) |
| [Go helloserver](https://github.com/golang/example/tree/7f05d217867b2af52b0a28c6d1c91df97e1b5b39/helloserver) | [桌面](ui/template-go-desktop.png) | [手機](ui/template-go-mobile.png) |

同尺寸的 Hub 前後截圖有相同的總覽卡片、畫布位置和主題色。狀態列計數隨上游來源與掃描範圍更新。瀏覽器驗證包含目錄方向鍵、搜尋與焦點回復、原碼與行號、播放和動態切換 reduced motion，並在類 GitHub Pages 子路徑實際讀取站點。68 筆可見文字對比抽查的最低結果為 8.60:1。 [瀏覽器紀錄](ui/evidence/template-browser.json) · [測試輸出](ui/evidence/template-tests.txt)
