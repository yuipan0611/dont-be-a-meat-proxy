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

沒有動到：Agent Mail 部署、bot、server/、`/login`、`/chat`。

## 帳號、小組與 Git 白板（真後端）

- **資料表**：`supabase/migrations/20261210000000_web_accounts_teams.sql`：`web_accounts`（一個人一筆，`is_admin` = Yui）、`web_identities`（Google／Discord／GitHub 登入身分）、`teams`、`team_members`（每組一位 `owner` = 組長）、`team_invites`（每組一條有效連結，7 天、10 人）。只授權 `service_role`，照既有 RLS 慣例。舊的 `groups`／`members`（Mail 組別與 Discord 名單）沒有改。
- **登入**：`/auth/google/login`（主要，需要 `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET_FILE`）、`/auth/discord/login`；`/auth/login` 有 Google 就用 Google。任何人都能登入。登入中再按 `?link=1` 會把該登入方式掛到同一個人。`WEB_ADMIN_EMAILS` 列的 Google 驗證信箱登入後成為管理員。
- **小組 API**：契約寫在 `web/src/teams.mjs` 檔頭。建組的人是組長、只管自己那組；管理員可以管所有小組（`GET /api/teams?all=1`）。加入一定要登入後自己按「加入」；最後一個名額兩人同時按，只有一人進得去（同一交易內計數＋加人）。建組不會開 Agent Mail。
- **Git 白板**：`web/src/github-git.mjs` 直接讀 GitHub REST API：

```
GET /api/git-boards/:boardId/git?offset=N                  ← 個人版：讀 map.repo（本專案）
GET /api/teams/:teamId/git-boards/:boardId/git?offset=N    ← 團隊版：讀組長在小組設定貼上的 repo
→ { commits:[{sha,parents,subject,author,authoredAt,url}], refs:[{name,sha}], tags, nextOffset, total, remote, defaultBranch }
```

  分支以 `refs/heads/*` 回傳（GitHub 上沒有本機／遠端之分），`HEAD` = 預設分支。**暫定**上限：20 個分支、預設分支 300 筆、其他分支各 100 筆，每個 repo 快取 2 分鐘。私人 repo 需要 `GITHUB_TOKEN_FILE` 的 token 讀得到。目前每組只有一張白板，`:boardId` 都讀同一個 repo（暫定）。
- **Agent Mail 工作回報、本專案的白板（`/api/git-boards/...` 不帶小組）、系統架構與原始碼**仍只給固定 Mail 組別（`WEB_GROUP_ID`）裡、已連 Discord 的有效成員與管理員，每次請求都重新核對；其他人看到空白板和「還沒接上 Agent Mail」提示，其餘回 403。

## MOCK 與暫定

**只在本機 demo／預覽**

- `web/scripts/build-git.mjs`：建置時對本機 checkout 跑 `git log` 產生 `.generated/git.json`；只有沒設定 GitHub 來源（demo）時才用，回應帶 `X-Hub-Mock: build-snapshot`。
- `web/src/demo.mjs`、`web/src/demo-data.mjs`：成員、工作回報、待決定事項是合成資料；小組用 `teams.mjs` 的記憶體版 store（`seedDemoTeams`）。
- `web/ui/preview.tsx`：靜態預覽用，攔截 `window.fetch`，小組 API 跑同一份 `createTeamsApi`＋記憶體 store。

**暫定（之後可改）**

- 登入 session 存在記憶體，4 小時；服務重啟要重新登入。
- `refs[].name` 短名 `origin/` 開頭當遠端分支（`parseRef`）。
- 卡片位置、連線、便利貼、設計版本框仍存在瀏覽器 localStorage（`hub-board:v2:<人>:<組>:<白板>`），不會同步給組員。`web/ui/board/model.ts` 的 `BoardState` 就是要存的形狀。
- 版本框設計圖只存在這台瀏覽器（IndexedDB），所以 CSP 有 `img-src 'self' blob:`。

**尚未做**

- 小組接上 Agent Mail（`teams.group_id` 欄位已留）。
- 「接上 Discord／GitHub／Drive」與「Yui 貓整理舊資料」兩個建組步驟，畫面只留提示。
- GitHub 登入（`web_identities` 已允許 `github`）。
- 批准／退回仍在 Discord，網頁只顯示。

## 操作

- Git 區照 Git Graph 的慣例：每列有分支／遠端／標籤徽章、說明、日期、作者、短 hash；本機和遠端在同一提交時合成一個徽章（`frontend | origin`）；合併提交變淡，被合併的分支用等寬圓角側臂接進合併點；HEAD 所在提交是空心點。浮動卡片有「全部分支／單一分支」篩選和「顯示遠端分支」。

- 空白處往任何方向拖曳就能平移，滾輪平移，Ctrl/⌘＋滾輪縮放，方向鍵、`+`、`-`、`0` 也可以；右下角小地圖可以點。
- 工具列：選取、新增便利貼、拉連線。拉到卡片或便利貼上會問「擋住／參考」，拉到提交白點上直接成為虛線引用。
- 工具列的「新增設計版本框」會在白板右側依序放 V1、V2、V3…；雙擊改名，拖進框裡的便利貼會跟著框移動，框和框之間拉線可選「下一版」（灰色箭頭）。
- 選取的卡片四邊會出現向外箭頭，從箭頭也能拉線。
- 掌尖是每條分支的最新提交；白點只對應真實提交，彎角只是路徑。
