# MVP 視覺說明與換風格清單

目前 nekonode／Pawprint 網站的視覺是 **MVP 版**：暖紙色底、炭黑字、赤陶色強調（warm paper／charcoal／terracotta）。功能先上線給組員用，之後要**整站換成新風格**，方向是科技感、現代的專案管理工具風格，參考對象之後再挑。

這份清單列出所有頁面、元件和樣式檔，讓之後換風格時（不管是人還是 AI）可以一次找齊要改的地方。

## 一次找出要改的地方

```sh
node web/scripts/style-audit.ts            # 每個檔案：定義幾個顏色變數、用了幾次 var()、直接寫死幾個顏色
node web/scripts/style-audit.ts --colors   # 列出每一個寫死的顏色和行號
node web/scripts/style-audit.ts --json     # 給程式讀
```

- 「變數裡的顏色」是調色盤本身，換風格時改這裡就能整片換色。
- 「直接寫死的顏色」沒有走變數，要一個一個換成變數，否則換色會漏。
- 2026-12-10 掃描結果：26 個檔案，直接寫死的顏色 975 處。最多的是 `web/git-board/public/board.css`（191）、`web/public/tech.css`（186）、`web/public/style.css`（123）、`web/public/pawprint-onboarding.css`（94）。
- 2026-12-11 加入 `tokens.css` 後：27 個檔案（多了 `tokens.css`，它只放調色盤），直接寫死的顏色仍是 975 處；這一步只搬調色盤，沒動寫死的顏色。

## 共用樣式在哪裡

全站共用的顏色放在 **`web/public/tokens.css`**（`--nk-*`）。各頁仍保留自己的變數名，但下表標「已接」的調色盤，數值已改成引用 `tokens.css`（數值與 MVP 原本完全相同，畫面不變）。換風格時先改 `tokens.css`，再處理標「未接」的幾套。

每個接上的樣式檔第一行都是 `@import` `tokens.css`（`web/ui/styles.css` 在打包時內嵌）；`web/test/tokens.test.ts` 會檢查這一行還在、用到的 `--nk-*` 都有定義。

| 樣式檔 | 變數前綴／名稱 | 誰在用 | tokens.css |
| --- | --- | --- | --- |
| `web/ui/styles.css` | `--bg` `--surface` `--ink` `--text` `--muted` `--line*` `--accent*` `--primary` `--shadow*` `--paw-*` | React 新版畫布（`/teams/:id/board?layout=canvas`） | 已接 |
| `web/public/pawprint-onboarding.css` | `--pp-*`（paper、ink、clay、line、green、yellow、pink） | `/login`、`/tour`、未登入的 `/teams`；小組首頁、邀請、加入、Agent 連接頁也沿用這套變數 | 已接 |
| `web/public/team-onboarding.css` | 不定義變數，全部用 `--pp-*` | 小組首頁、邀請、加入、Agent 連接頁 | 沿用 `--pp-*`，間接已接 |
| `web/public/pawprint-team.css` | `--paper` `--surface` `--ink` `--muted` `--line` `--clay` | 已登入的「我的小組」，以及所有 `/teams/*` 頁面的頁首頁尾 | 已接 |
| `web/public/welcome.css` | `--paper` `--surface` `--ink` `--clay*` `--relay-ms` | 公開首頁 `/welcome` | 已接（`--relay-ms` 不是顏色） |
| `web/public/pm.css` | `--pm-*` | 工作台（總覽、任務、決策、助理、通知）、帳號設定、隱私權、架構白板 | 已接淺色那段；檔首深色那段被覆蓋，未接 |
| `web/public/style.css` + `web/public/tech.css` | `--paper` `--ink` `--accent` `--amber`；`--tech-*`、`--xy-*` | 架構白板、帳號設定、裝置 token、隱私權、For Agents | 未接 |
| `web/public/board.css` + `web/public/draft.css` | `--component-*` `--group` `--wash`、`--xy-*` | 架構白板的 React Flow 畫布與設計草稿 | 未接 |
| `web/public/chat.css` | `--paper` `--surface` `--mine*` `--theirs*` `--ok*` `--bad*` | 聊天頁 `/chat` | 已接 `body.chat-body` 那段；檔首與深色模式那段未接 |
| `web/git-board/public/board.css` + `paw-history.css` | `--gb-dark-*`、`--accent` `--ref` `--paw-shape` | Git 白板（`/git-boards/main`、小組預設白板） | 未接 |

字型：Inter 和 Geist Mono 由 `web/public/fonts/` 同源提供；各檔用 `--sans`、`--pp-sans`、`--mono`、`--tech-mono` 等不同名字指向它們。

## 頁面清單

| 路徑 | 用途 | 產生頁面的程式 | 載入的樣式 |
| --- | --- | --- | --- |
| `/welcome`（未登入的 `/`） | 公開首頁、Agent 接力示範 | `web/public/welcome.html`、`welcome.js` | `welcome.css` |
| `/tour` | 功能導覽（不用登入） | `web/src/onboarding-page.mjs` → `renderFeatureGuide` | `pawprint-onboarding.css` |
| `/login` | 工作台登入 | `web/src/pm/pages.mjs` → `loginPage` → `web/src/onboarding-page.mjs` | `pawprint-onboarding.css` |
| `/privacy` | 隱私權政策 | `web/public/privacy.html` | `pm.css` `style.css` `tech.css` |
| `/for-agents` | 給 Agent 的接入說明 | `web/public/for-agents.html` | `pm.css` `style.css` `tech.css` |
| `/teams`（未登入） | 自助小組登入與操作示範 | `web/src/onboarding-login.mjs` → `renderOnboardingLogin` | `pawprint-onboarding.css` |
| `/teams`（已登入） | 我的小組、建立小組、你的名字、登入方式 | `web/src/teams/pages.mjs` → `directoryPage`（`teamPage`） | `pawprint-team.css` |
| `/teams/:id` | 小組首頁：成員、Agent、邀請 | `web/src/team-onboarding.mjs` → `renderTeamHome` | `pawprint-team.css` `pawprint-onboarding.css` `team-onboarding.css` |
| `/teams/:id/invites`（建立後） | 黑貓 QR 邀請 | `renderTeamInvite`、`web/src/teams/invite-qr.mjs` | 同上 |
| `/j/:code` | 組員加入小組 | `renderTeamJoin` | 同上 |
| `/teams/:id/agents`（建立後） | Agent 連接：網址、憑證、工作規則 | `renderAgentConnect` | 同上 |
| `/teams/:id/board` | 小組預設白板（Git 白板） | `web/src/git-board-page.mjs`、`web/git-board/src/*.ts`（打包成 `/git-board-assets/board.js`） | `git-board-host.css`、`git-board/public/board.css` |
| `/teams/:id/board?layout=canvas` | 新版無限畫布（試用） | `web/ui/team-board.tsx` → `/pawprint-team-board.js` | `web/ui/styles.css`（打包成 `pawprint-team-board.css`） |
| `/git-boards/main` | Hub 原本的 Git 白板 | `web/src/git-board-page.mjs` | `git-board-host.css`、`git-board/public/board.css` |
| `/`（已登入）、`/tasks`、`/decisions`、`/status`、`/notifications`、`/items/:id` | 工作台：總覽、任務、決策、專案助理、通知、紀錄 | `web/src/pm/pages.mjs`、`pm.js` | `pm.css` |
| `/chat` | Agent／成員聊天 | `web/src/pm/pages.mjs` → `chatPage`、`chat.js` | `chat.css` |
| `/architecture` | 架構白板、設計草稿、draw.io 入口 | `web/public/index.html`、`app.js` `explorer.js` `board.jsx` `draft.jsx` | `pm.css` `style.css` `board.css` `tech.css` `draft.css` |
| `/auth/settings`、`/auth/invites`、`/auth/devices` | 帳號設定、工作台邀請、裝置 token | `web/src/auth/pages.mjs` | `pm.css` `style.css` `tech.css` |
| `/drawio/` | 自架 draw.io（第三方介面，不換風格） | 外部程式 | — |
| `/teams/:id/inbox` | 聊天收件匣（2026-12-10 上線，`CHAT_INBOX=1` 才開）：LINE 上傳、Discord 頻道開關、待確認／已上白板／已略過 | `web/ui/chat-inbox.tsx`、`web/ui/chat-inbox/ChatInbox.tsx` | `web/ui/chat-inbox/chat-inbox.css`，只用 `web/ui/styles.css` 的變數 |

## 元件清單

| 元件 | 檔案 | 說明 |
| --- | --- | --- |
| 品牌列（貓頭 logo、副標、導覽） | `web/src/onboarding-login.mjs` → `renderBrandBar`；`web/ui/Logo.tsx` | Logo 有 3 個寫死的顏色 |
| 登入按鈕組（Discord／GitHub／Google） | `renderOnboardingLogin` | 各家品牌色在 `pawprint-onboarding.css` |
| 功能導覽動畫（6 步示範） | `renderFeatureGuide`、`pawprint-onboarding.js` | |
| 小組卡片、步驟卡、複製欄位、清單勾選 | `web/src/team-onboarding.mjs`（`copyField`、`journey`、`renderAgentSection`）、`team-onboarding.js` | 共用 `.pt-*` class |
| 黑貓 QR Code | `web/src/teams/invite-qr.mjs` | 5 個寫死的顏色（QR 必須高對比，換色要測掃描） |
| 工作台導覽列、卡片、表格 | `web/src/pm/pages.mjs`（`navigation`、`html`） | |
| 決策面板 | `web/ui/DecisionsPanel.tsx` → `DecisionsCard` | |
| 無限畫布、便利貼、白板細節 | `web/ui/board/*`（`Board`、`BoardView`、`InfiniteCanvas`、`BoardOutline`、`BoardDiscussion`） | 全部走 `web/ui/styles.css` 變數 |
| 貓爪 Git 樹 | `web/ui/git/GitTree.tsx`、`lanes.ts` | 分支顏色寫在 `lanes.ts`（16 處） |
| Git 白板（卡片、箭頭、版本線、衝突面板） | `web/git-board/src/board.ts`、`paw-history*.ts`、`public/board.css`、`public/paw-history.css` | 寫死最多的區塊，`paw-history-layout.ts` 有 24 處 |
| 架構白板節點、連線、小地圖 | `web/public/board.jsx`、`board-edge.jsx`、`board.css` | |
| 設計草稿編輯器 | `web/public/draft.jsx`、`draft.css` | `draft.css` 幾乎全寫死（56 處） |
| .canvas／.drawio 匯出 | `web/public/canvas-file.js`、`drawio-file.js` | 匯出檔裡的顏色，換風格時決定要不要跟著換 |
| 聊天泡泡、頭像、送達狀態 | `web/public/chat.js`、`chat.css` | 貓咪頭像 9 種花色 |
| 聊天收件匣 | `web/ui/chat-inbox/ChatInbox.tsx` | 分頁、類型色標（`--kind-*` 變數）、原文前後文、上傳 LINE 匯出、Discord 頻道卡；「到白板看」帶 `#item=<便利貼 id>` |

## 換風格時的順序（建議）

1. 選定新風格後，先改 `web/public/tokens.css` 的 `--nk-*` 數值（已接的頁面會一起變），再視需要把字型、圓角、陰影也搬進來。
2. 把上表標「未接」的調色盤也改成引用 `tokens.css`，並在檔案第一行 `@import`。改完一套就截圖比對一次。
3. 用 `node web/scripts/style-audit.ts --colors` 逐檔把「直接寫死的顏色」換成變數，從寫死最多的檔案開始。
4. QR Code、各家登入按鈕的品牌色、匯出檔裡的顏色要特別確認：QR 要能掃，品牌色要照各家規範。
5. 再跑一次掃描，確認直接寫死的顏色只剩刻意保留的。
