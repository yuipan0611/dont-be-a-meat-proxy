# Claude 前端返工與 Codex 分工

請接續公開前端分支 `claude/light-web-redesign` 的 `5e3bd313615f`。工作範圍是這個隔離工作區內的前端、預覽和相關測試。可本機提交。請勿推送、部署、修改正式資料或接觸憑證。

## Claude 負責

1. 依已確認的兩張原稿完成畫布。現有分支已把 Git 樹移到共用畫布，也有四邊控制。請補齊可移動的 V1、V2、V3 設計卡、版本連線和旁邊的便貼。保留貓掌分支、提交圓點與圓角岔路。整張圖一起平移和縮放。
2. 把設計稿中的互動做實。從四邊箭頭拖出預覽，靠近目標時吸附並高亮，放開後保留正確方向。便貼能連到實際提交。空白放開和 Esc 可取消。移動 V2 後兩側版本線仍接住，重新載入後能查到同一份資料。
3. 讓產品路徑使用正式 Hub 已有的契約。個人舊板走 `/api/git-boards/:boardId`，自助小組走 `/api/teams/:teamId/git-boards/main`。以 GET 白板快照、GET `/git`、POST `/ops`、GET `/events` 為整合點。請用合成資料做可重跑的契約測試。現有 `X-Hub-Mock: build-snapshot` 只留在清楚標示的展示模式。正式模式遇到 401、403、404 或連線失敗應如實呈現。localStorage 可存視角與明確標示的草稿。共享卡片、便貼、連線和提交引用要用伺服器資料，讓另一個瀏覽器重開也能看到。以既定契約整合，遇到契約缺項列給 Codex。
4. 維持暖白、陶土色和黑貓。驗收先集中在白板與小組前端入口。交付本機提交 SHA、啟動方式、已跑測試，以及同畫布平移縮放、V2 拉線或移動、雙工作階段持久化的操作證據。若測試用替代服務，寫清楚驗到哪一層。

定稿圖片在本機 Pawprint Board 工作區的 `docs/design/pawprint-board/infinite-board-design-versions-concept.png` 和 `docs/design/pawprint-board/design-versions-four-side-connectors.png`。派工附其確切路徑。

## Codex 負責

維護正式 Hub 的 API、資料庫和 IAM。負責 OAuth、黑貓 QR 入組、Agent 命名、Git 快照與權限，並在收到前端回報後用正式契約整合驗收。真人登入與授權由帳號持有人操作。

返工討論保留在 `docs/discussions/`，有需要調整的功能規格用 `docs/specs/`，檔名使用小寫英文與連字號。

## 目前已部署的白板契約

| 呼叫 | 需要處理的資料與行為 |
| --- | --- |
| `GET <白板路徑>` | 取得 `boardId`、`revision`、`items`、`conflicts`、`git`、`viewerId`。有 Git 資料時也會有 `graphOrigin`。|
| `GET <白板路徑>/git?offset=0&limit=200` | 每筆提交包含 `sha`、`parents`、`subject`、`author`、`authoredAt`、`url`。分頁跟 `nextOffset`，分支和標籤讀 `refs` 與 `tags`。|
| `POST <白板路徑>/ops` | JSON 至少含 `opId`、`baseRevision` 和 `kind`。新便貼用 `upsert`，`item` 含 `id`、`type: "note"`、`x`、`y`、`text`。更新用最近收到的 `item.version` 作為 `expectedVersion`。HTTP 409 時採用伺服器回傳的目前狀態，讓使用者看見衝突。|
| `POST <白板路徑>/ops` 新版設計 | `kind: "design-add"`、`item.type: "design"`、`item.design` 含 `image`、`date`、`reason`、`series`、`version`。有 `previousId` 時，伺服器建立下一版和版本連線。移動設計卡走一般 `upsert`，帶回原圖和 `expectedVersion`。|
| `POST <白板路徑>/ops` 連線 | `kind: "upsert"` 與 `item.type: "arrow"`。端點用 `fromId`／`toId`，連到直接顯示在 Git 樹上的提交時用 `fromSha` 或 `toSha`。同一端只給 ID 或 SHA。方向欄位為 `fromSide`、`toSide`，值為 `top`、`right`、`bottom`、`left`。|
| `GET <白板路徑>/events` | 原生 EventSource，事件 `data` 為更新後白板快照。正常斷線會重接，前端依較新的 `revision` 更新。|

團隊頁沿用同源登入 cookie。401 表示需要登入，403 表示目前操作未獲授權，404 也可能表示登入者不是該小組成員。上述契約取自目前白板 API 與小組路由。 [白板 API](../../web/git-board/server.mjs) · [操作與快照](../../web/git-board/api/operations.mjs) · [小組路由](../../web/src/teams/routes.mjs)

## 客戶端初步整合結果

以 Claude 尚未提交的 `web/ui/board/hub.ts`（SHA-256 前綴 `ec2041dc274ae0e0`）直接呼叫真實白板處理程式，資料寫入獨立的 SQLite 測試檔。兩個合成身分讀到同一份 Git、便貼與指向提交的虛線。重送同一操作 ID 維持原修訂，過期的物件版本得到 HTTP 409 且保留已存文字。另一項測試經真正的 SSE 回應收到 V1→V2→V3 與兩條版本線。這輪涵蓋客戶端與服務協定，完整前端操作與正式雙帳號仍待測。

隨後以 Claude 未提交的前端搭配同一白板處理程式，用桌面與手機尺寸的兩個獨立瀏覽器工作階段驗收。Git 貓掌與 V2 同步平移 80 px，放大到原尺寸的 1.2 倍。選 V2 出現四個箭頭，拖動後兩條版本線跟著更新。桌面建立的便貼即時在另一個瀏覽器出現，重新載入後保留。從便貼右側箭頭拉到提交圓點，畫面有預覽，伺服器保存指向該 SHA 的虛線。以上使用合成身分和獨立的 SQLite 檔。待 Claude 出本機提交後再驗同一份版本。

## 合併前的功能差異

- 返工版的離線草稿以 API 路徑作為瀏覽器儲存的 key。合併前改成在伺服器回傳已驗證的 `viewerId` 後，才依白板及身分讀取和儲存。換帳號、登出或驗證失敗時清除畫面的草稿，保留原作者自己的本機資料。無法證明歸屬的舊草稿不遷移到任何帳號。驗收需在同一瀏覽器依次以兩個合成成員登入同一組。
- 正式白板已有管理員匯入 Git 快照、物件討論回覆、以文字／標籤／SHA 搜尋白板，及顯示小組名稱。返工版目前缺少同等入口。整合時要保留這些已上線流程，並用既有角色與資料來源。

## 返工交付與新版入口

Claude 提交 `6d565d1`。在隔離的前端分支先驗證同一畫布平移、縮放、V2 拖動後版本線仍相連、四側拉線、便貼連到實際提交、跨瀏覽器同步和重開。Codex 在 `1071965` 補上已登入身分的草稿隔離，在 `869cfcc` 補上搜尋和物件討論，在 `d91e2be` 補上管理員 Git 匯入和 Hub 掛載入口。

正式 Hub 的整合分支以既有成員驗證呈現小組名稱和角色，同一份白板可從標準白板選「試用新版畫布」到 `/teams/<team-id>/board?layout=canvas`，也可回到標準白板。新版能上傳第一張設計稿、從選取的卡片加 V2、V3，由 API 保存版本關係。角色由同源 Hub API 檢查，普通組員直接送匯入請求得到 HTTP 403。標準白板提供分區整理、釘選、衝突記錄等尚待對齊的操作。

`PAWPRINT_BROWSER=1 node --test web/test/integration/pawprint-teams.test.mjs` 用獨立 PostgreSQL、合成 OAuth 回應和兩個瀏覽器執行入組、Agent 命名、兩種白板互通、匯入、討論與 V1 至 V3。正式服務的真人登入、實際手機掃碼和雙成員操作另待驗收。
