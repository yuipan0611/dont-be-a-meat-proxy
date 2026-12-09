# Hub Web App（淺色同畫布版，WIP）

React 19 + TypeScript，esbuild 打包。設計依 12/8 確認的同畫布原稿：暖紙、炭墨、克制陶土橘、原黑貓 Logo。同一張無限白板上放貓臂 Git 樹（預設在左）、便利貼和成員卡片，三者共用同一組平移與縮放。repo 選擇和提交詳情是浮在畫面上的 UI。

> 分支 `claude/light-web-redesign`，尚未開 PR，等後端接線核對完成再開。

## 重跑

需要 Node >= 22。

```sh
npm ci --prefix web
npm test --prefix web            # tsc --noEmit + node --test（*.test.mjs、*.test.ts）
npm run build --prefix web       # architecture.json + git.json（mock）+ ui/app.js、app.css

# 用另一個 checkout 的真實 Git 歷史當 mock 資料，例如 pawprint-board
MOCK_GIT_REPO=/path/to/pawprint-board node web/scripts/build-git.mjs
DEMO_PORT=8084 node web/src/demo.mjs
# 開 http://127.0.0.1:8084/teams/team-1 或 http://127.0.0.1:8084/
```

靜態預覽（不需後端，全部假資料，給人直接點開看）：

```bash
node web/scripts/build-preview.mjs   # 產出 web/.generated/preview/（index.html + preview.js/css）
```

`npm run demo` 會先跑 prebuild，`git.json` 會被重建成本 repo 的歷史。想看別的 repo，請在 build 之後直接執行 `node src/demo.mjs`。

## 套用範圍（相對 master）

| 範圍 | 檔案 |
|---|---|
| 新前端 | `web/ui/**`（teams/（小組、邀請、加入頁與黑貓 QR，QR 程式沿用 design-drafts/invite-qr-impl）、App、LoginPage、board/、git/、ActivityView、ArchitectureView、DecisionsPanel、styles.css、types.ts、api.ts、invite.ts、Logo.tsx） |
| 建置 | `web/scripts/build-ui.mjs`（入口 `ui/main.tsx`）、`web/scripts/build-git.mjs`（**MOCK**）、`web/package.json`、`web/tsconfig.json` |
| 伺服器 | `web/src/server.mjs`（新靜態資源表、`/teams*` 回傳 SPA、**MOCK** git-board 路由）、`web/src/main.mjs`、`web/src/demo.mjs` |
| 移除 | `web/public/{app.js,board.jsx,board.css,explorer.js,pages.js,style.css,tech.css}`、`@xyflow/react`、`web/test/pages.test.mjs`、`web/DESIGN.md` |
| 部署同步 | `deploy/web/caddy.routes`（改成 `/ /teams /teams/* /join/* /app.js /app.css /fonts/… /ui-licenses.txt /auth/* /api/*`）、`ops/l09_launch.py`（就緒檢查改看 `/app.js`） |
| 測試 | `web/test/ui-board.test.ts`、`ui-git.test.ts`、`ui-contract.test.ts`、`server.test.mjs`（新增 git-board 與 `/teams` 測試） |

沒有動到：Agent Mail 部署、bot、server/、supabase/ migrations、Discord 登入流程、`/login`、`/chat`。

## Git 資料介面

前端只吃 Hub 的契約（`web/ui/types.ts` 的 `GitBoardPage`）：

```
GET /api/git-boards/:boardId/git?offset=N
GET /api/teams/:teamId/git-boards/:boardId/git?offset=N   ← 團隊版只多 URL 前綴
→ { commits:[{sha,parents,subject,author,authoredAt,url}], refs:[{name,sha}], tags, nextOffset, total, remote }
```

`web/ui/git/contract.ts` 把它轉成畫面用的 snapshot，「載入更早的提交」會依 `nextOffset` 往後接頁並去掉重複。

## MOCK 與猜測（接線時請核對）

**MOCK（正式接線要換掉）**

- `web/scripts/build-git.mjs`：建置時對本機 checkout 跑 `git log` 產生 `.generated/git.json`，形狀與契約相同。
- `web/src/server.mjs` 的 git-board 路由：只檢查登入成員，回應帶 `X-Hub-Mock: build-snapshot`，用固定快照分頁（每頁 100）。任何 `:teamId`、`:boardId` 都回同一份快照，**沒有**做組別或白板權限檢查。
- `web/src/demo.mjs`、`web/src/demo-data.mjs`：成員、工作回報、待決定事項全是合成資料。
- `web/ui/preview.tsx`：靜態預覽用，攔截 `window.fetch` 回假資料（`web/preview/sample-git.json` 是範例 repo 的歷史，作者名已換掉），用 hash 切頁。只給預覽用，正式 `ui/main.tsx` 不會載入。

**猜測（GUESS，標在程式註解裡）**

- 團隊前綴 `/api/teams/:teamId`（`TEAM_PREFIX`）。
- 預設 boardId `main`；UI 路由 `/teams/:teamId`、`/teams/:teamId/boards/:boardId` 或 `?board=`。
- `refs[].name` 我假設是完整名稱（`refs/heads/x`、`refs/remotes/origin/x`、`HEAD`）；若只給短名，`origin/` 開頭當遠端分支，其餘當本機分支。mock 現在輸出完整名稱並附 `HEAD`。
- `tags`、`remote` 的形狀（目前 `remote` 接受字串，或帶字串 `url`／`name` 的物件）。

**只在瀏覽器**

- 卡片位置、連線（擋住／參考／下一版）、便利貼、設計版本框、便利貼→提交的虛線引用都存在 localStorage `hub-board:v1`。後端目前是唯讀，換瀏覽器就不見，也不會同步給組員。需要後端存放時，`web/ui/board/model.ts` 的 `BoardState` 就是要存的形狀。

**尚未做**

- Google 登入：現在仍是 Discord，單一固定組（`WEB_GROUP_ID`）。
- 建組、邀請連結、黑貓 QR 的**後端**（Yui／Codex 負責）。前端頁面已做好：`/teams`（你的小組、開一個小組、輸入邀請碼）、`/teams/:id/invite`（複製連結、黑貓 QR、重設連結、組員名單，只有組長看得到）、`/join/:code`（登入後明確按「加入小組」）。未登入時邀請碼先存在 sessionStorage `hub-invite`，登入回來會直接帶到加入頁。
- **MOCK**：`web/src/mock-teams.mjs` 只在 demo 掛上，回應帶 `X-Hub-Mock: teams`；正式 `createApp` 沒傳 `teams` 時 `/api/teams*`、`/api/invites*` 一律回 501，POST 仍只開放登出。檔頭列了我猜的 API 形狀，請以 Hub 實作為準。建組不會開 Agent Mail。
- 「接上 Discord／GitHub／Drive」和「Yui 貓整理舊資料」兩個建組步驟還沒做，畫面只留提示。
- 批准／退回仍在 Discord，網頁只顯示。
- 架構掃描（`scan-architecture.mjs`）不讀 `.ts/.tsx`，所以 `web/ui` 不會出現在「系統架構」頁；`architecture-notes.mjs` 還留有舊的 `web/public/explorer.js` 說明條目。
- **暫定**：版本框的設計圖只存在這台瀏覽器（IndexedDB，`ui/board/images.ts`），用 blob: 網址顯示，所以 CSP 改成 `img-src 'self' blob:`。之後由後端存圖時，換掉 `saveImage`／`loadImage` 即可，CSP 可改回。
- 已先支援 `feat/dashboard-fields` 的新欄位（`failed` 階段、`blocker`、Issue `stage`），欄位不存在時照舊顯示。

## 操作

- Git 區照 Git Graph 的慣例：每列有分支／遠端／標籤徽章、說明、日期、作者、短 hash；本機和遠端在同一提交時合成一個徽章（`frontend | origin`）；合併提交變淡，被合併的分支用等寬圓角側臂接進合併點；HEAD 所在提交是空心點。浮動卡片有「全部分支／單一分支」篩選和「顯示遠端分支」。

- 空白處往任何方向拖曳就能平移，滾輪平移，Ctrl/⌘＋滾輪縮放，方向鍵、`+`、`-`、`0` 也可以；右下角小地圖可以點。
- 工具列：選取、新增便利貼、拉連線。拉到卡片或便利貼上會問「擋住／參考」，拉到提交白點上直接成為虛線引用。
- 工具列的「新增設計版本框」會在白板右側依序放 V1、V2、V3…；雙擊改名，拖進框裡的便利貼會跟著框移動，框和框之間拉線可選「下一版」（灰色箭頭）。
- 選取的卡片四邊會出現向外箭頭，從箭頭也能拉線。
- 掌尖是每條分支的最新提交；白點只對應真實提交，彎角只是路徑。
