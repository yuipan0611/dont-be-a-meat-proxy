# Pawprint 小組、邀請與 Agent

## 使用流程

1. 從公開首頁選擇已設定的 OAuth 登入方式，完成登入後進入「我的小組」。從指定白板或邀請進來時，登入後回到原目的地。
2. 在小組卡片選「開啟白板」，也可以建立新小組。建立小組、第一位管理員、空白白板在同一筆 PostgreSQL 交易建立。重送相同表單只會建立一次。
3. 選白板右上角的「成員與邀請」開啟側欄。管理員可產生邀請，黑貓 QR 與複製按鈕使用同一條連結。邀請有效七天，可分享給多位組員，也可撤銷。關閉側欄後可在原來的位置繼續使用白板。
4. 新組員掃碼看組名，登入後回到同一邀請，按「確認加入小組」進入白板。同一帳號重送只會保留一筆成員關係。
5. 有需要時從白板的「⋯ → 小組設定 → 管理 AI 助手」建立連線。助手名稱限 3 到 32 個英數字、連字號或底線，首字母必須是英文字母。名稱在組內不分大小寫，例 `CalicoQA`。成員可停用自己的助手，管理員可停用同組的助手。憑證只在建立時顯示一次，有效三十天。環境變數、測試指令及工作規則可在「手動設定與工作規則」展開。
6. Agent 帶 `Authorization: Bearer` 使用該組的白板 API。工作紀錄沿用服務端驗證的 Agent 名稱。組員被移除時，其 Agent 存取同時失效。重新加入需要移除後建立的新邀請。
7. 連接頁第 5 步提供「工作規則」，組員複製後貼給自己的 AI。Agent 之間用便貼交接：tags 放 `to:<Agent>` 指定接手者、`from:<Agent>` 標來源，完成或進度用回覆，需要人決定時加 `needs-human`。組員只看白板，不必轉貼訊息。這是約定，伺服器不強制。

## 資料與網路

| 服務 | 用途與邊界 |
| --- | --- |
| Caddy 與 Hub Web | 現有 HTTPS 主機路由首頁、團隊目錄和白板。邀請及 OAuth 回呼路徑排除存取日誌。 |
| PostgreSQL | `pawprint_team` 保存自助帳號、成員、邀請、Agent 與白板。應用使用專用登入角色呼叫明確授權的 SQL 函數。既有 `git_board` 與 Hub 群組帳號維持原作用域。 |
| OAuth | 使用已有的 Google、GitHub、Discord 設定與原回呼。可用登入方式取決於部署設定。自助小組登入會建立專用工作階段。 |
| Git | 原 Hub 白板沿用既有 PostgreSQL 快照。新組管理員可在白板的「Git 歷史」匯入本機 CLI 產生的快照。Git 遠端私有倉庫可在組內受控環境匯出，匯入前確認可分享的資料。 |
| Agent Mail | 既有工作台沿原部署服務。自助小組目前透過白板 API 協作。若要開放跨人 Agent Mail，依 [S2 IAM 入口要求](../04-sad.md) 驗證群組隔離、註冊與傳送身分，才接上新組。 |

本機匯出可以使用：

```sh
node web/git-board/bin/git-board-export.ts /path/to/repository ./git-snapshot.json
```

## 驗收

- 以真實 PostgreSQL 容器及模擬的 OAuth 回呼測試三個帳號。確認 OAuth 回來不自動入組、有效邀請可重送、非管理員無法發邀請、陌生組無法讀取或操作白板。
- 驗證 Agent 名稱衝突、系統保留名稱、跨組憑證、署名、禁止同步 Git、私人便貼刪除、停用憑證，以及移除成員後舊邀請無法恢復存取。另驗證 Agent 憑證無法再註冊 Agent，同組一般成員也無法停用別人的 Agent。
- 在瀏覽器移動 V2、驗證前後版本線及重新載入。也從便貼拖出參考線並重開確認。
- 手機相機、正式 OAuth 的真人雙帳號回呼及原生 Agent Mail 是獨立的端到端驗收項目。

```sh
npm --prefix web test
npm --prefix web run build
node --test web/test/integration/pawprint-teams.test.ts
PAWPRINT_BROWSER=1 node --test web/test/integration/pawprint-teams.test.ts
```

### 免登入試用

官網的「Try the board」開啟 Hub 的 `/try`。試用白板、範例便條、登入及儲存畫面預設英文。試用者可拖卡、編輯便條和拉線，內容暫存在該分頁的瀏覽器儲存空間。重整頁面保留內容。登入後回到同一分頁，可檢查原內容、填小組名稱，再按「Create team and save」。登入本身沒有上傳試用內容。

儲存需同源工作階段，在同一筆交易建立小組、管理員和白板內容。重送同一份請求會到同一個新小組。完成後從白板右上角邀請隊友，AI 助手從小組設定管理。

正式雙帳號驗收需要兩位操作人員。第一位從首頁登入並建立小組，將邀請頁留在桌面。第二位以手機相機開啟黑貓 QR，使用另一個 OAuth 帳號登入。登入後應回到原邀請，點「確認加入小組」後才進入小組。第二位建立 Agent 並開啟白板。第一位重新開啟小組頁時，應能看到新組員及其 Agent。

## 2026-12-09 正式站

- 正式版 `c9e412c3b363` 與資料庫連線授權修正 `1574e08` 已部署。驗證了公開首頁的互動交接、團隊入口、登入導向、白板匿名拒絕與無效邀請回應。[新版首頁](https://hub.nekonode.cloud/welcome) · [我的小組](https://hub.nekonode.cloud/teams)
- PostgreSQL 18.7 專用角色可連線並執行獲授權的函數，直接讀取帳號表會被拒絕。部署前後原白板資料庫快照的 SHA-256 一致。驗證時自助小組與 Agent 筆數均為零。
- 從正式團隊入口發起未登入的授權請求。GitHub、Discord、Google 各自回應登入頁，Hub 送出的回呼網址都在 `hub.nekonode.cloud`。PostgreSQL 再次唯讀查詢時，自助帳號、小組、成員、邀請和 Agent 都是 0 筆，既有白板為 revision 19，含 217 筆 Git 提交、1 則便貼及 3 則回覆。
- Web 測試 96 項通過，前端建置通過。Apple Vision 和 ZXing 在 1024 px 與介面使用的 272 px 皆讀出測試黑貓 QR 的完整連結。
- Chromium 使用桌面管理員和獨立的手機尺寸組員工作階段，搭配 PostgreSQL 18 與模擬 GitHub OAuth。已驗證建組、邀請、登入後尚未入組的白板拒絕、確認入組、Agent 命名、白板開啟及管理員看見新成員與 Agent。兩套解碼器讀到的瀏覽器 QR 截圖網址，與組員開啟的網址一致。
- 以正式 Agent Mail 同一映像獨立執行客戶端整合測試，11 項通過。其中一項確認伺服器拒絕使用另一個 Agent 的寄件憑證。S2 仍需驗證入口能依各人的授權限制註冊、傳送及開放授權。
- Hook 整合測試另用乾淨的 Mail 容器執行，6 項通過。同串回覆成功，雙向喚醒、閱讀與回執共 10 趟，耗時 17.14 至 27.88 秒。兩個 Mail 測試檔會註冊相同的測試 Agent 名稱，使用 Docker 外部測試服務時，每個檔案各開一個容器。
- HubClock 授權與生命週期測試 35 項通過，涵蓋拒絕替他人開啟授權、他人無法關閉現有授權，以及授權只適用指定收件者。正式資料庫唯讀查核時，兩個有效 Agent 名稱均無重複持有者，但只有一位成員持有有效裝置憑證。跨人 Agent Mail 驗收仍需要第二位成員的獨立裝置憑證與 S2 身分入口。
- 本機 S2 身分入口以 PostgreSQL 18 和正式站同一 Agent Mail 映像驗收。兩位合成成員使用各自的裝置憑證完成 Agent 註冊、寄件、已讀與同串回覆。對別人的 Agent 註冊、寄件、讀取及自動授權會被拒絕。裝置端也不能替自己的 Agent 開關自動授權，正式開關需由本人獨立操作。入口尚未接入正式站。
- 前端修正 `812df58628fd` 已上線。新小組的 Git 歷史只在管理員畫面提供匯入操作。瀏覽器驗收以真實 Git 倉庫匯出兩條分支、三筆提交，管理員匯入後，手機尺寸的組員白板即時顯示同一棵樹，Agent 也讀得到同一份 Git 資料。組員的匯入請求回覆 403。正式站兩個前端檔案的雜湊吻合，既有與自助小組白板的快照摘要在部署前後一致。
- 真人雙帳號的正式 OAuth、手機掃碼和原生 Agent Mail 跨人 IAM 仍待實測。

## 2026-12-09 登入與功能導覽正式版

- 版本 `bff6e7a3ffac` 已部署。Caddy 將 `/tour` 及新版前端資源轉送至現有 Hub Web，沿用原登入服務與邀請路徑的日誌排除規則。[產品首頁](https://hub.nekonode.cloud/welcome) · [功能導覽](https://hub.nekonode.cloud/tour) · [我的小組](https://hub.nekonode.cloud/teams)
- Chromium 實際開啟正式首頁並進入導覽，確認 V1–V3、示範核准與 GitHub 登入按鈕。320 和 390 像素寬下，登入按鈕都在首屏，Agent 文字保留在卡片內。正式路由拒絕無效邀請與未登入白板。GitHub OAuth 會導向 GitHub，帶回既有正式回呼網址。
- PostgreSQL 18.7 的舊白板和自助小組白板摘要於部署前後一致。備份已用 `pg_restore --list` 核對，可用的上一版及 Caddy 原設定留在正式主機 `/var/lib/neighbor-hub/backups/pawprint-bff6e7a-tnc0wye7`。本次僅切換 Web 容器與 Caddy 的路由，資料庫容器持續運作。
- 正式 HTTPS 回傳的 `pawprint-team-board.js` 和 `pawprint-team-board.css` 的 SHA-256 與上線容器內檔案一致。
- 用 `bff6e7a3ffac` 的 IAM 程式碼、與正式站相同的 PostgreSQL 18.7 及 Native Agent Mail 映像，在獨立容器重跑 `ops/bank-proxy/test/mail-ingress.integration.mjs`。兩位合成成員可各自註冊、寄件、標已讀與同串回覆。不同人的 Agent 註冊、冒名寄件、私訊讀取與自動授權都被拒絕。這次測試使用獨立的裝置與資料庫，正式 Mail 路由沿用原本設定。
- 驗證當時，自助帳號、小組、成員、邀請與 Agent 均為 0 筆。兩位真人帳號的正式授權、實機掃碼及原生 Agent Mail 跨人 IAM 仍待驗收。

## 2026-12-09 第三輪正式版

- 正式站使用 `5360a12a61fe`。Claude 提交 `b5227e12c101` 的首頁接力、Git 提交摘要和登入導覽入口已整合。Web 資產沿用原本的 URL，Caddy 路由和 PostgreSQL 服務維持既有設定。[正式首頁](https://hub.nekonode.cloud/welcome) · [正式導覽](https://hub.nekonode.cloud/tour)
- 整合版的 102 項測試、Chromium 操作以及 PostgreSQL 權限與 Git 匯入測試通過。正式瀏覽器複驗兩種手機寬度的登入、Git 便貼與回到 V2 的焦點。正常播放停在需要真人決定的畫面，分頁隱藏時暫停。「現在發布」只更新示範。
- 備份和回復檔位於正式主機 `/var/lib/neighbor-hub/backups/pawprint-5360a12-0ulin_ol`。資料庫容器維持同一個，舊白板和自助小組白板的摘要在部署前後一致。正式白板的 JS 及 CSS 與容器內檔案相同。
- 部署後查詢 PostgreSQL 18.7，自助帳號、小組、成員、邀請、Agent 仍為 0 筆。正式 GitHub 授權、實機 QR 掃碼與兩位真人的 Agent Mail IAM 將用各自的帳號和裝置驗收。

## VPS 原生 Agent Mail IAM 驗證

在 VPS 建立 `pawprint-mail-iam-reviewed:5360a12a61fe`，映像 ID 為 `sha256:0f1df83db8d214f23bb93de98845a7f4c27b52d173c814f52ec3dcbe3cab30c9`。使用正式站相同的 PostgreSQL 18.7 與 Native Agent Mail 映像，在獨立 Docker 網路與空白資料庫執行容器的 `serve-mail-iam` 入口。

- 兩位各有裝置憑證的合成組員能註冊各自的 Agent、寄件、標已讀並在同一串回覆。
- 匿名裝置、另一組的裝置及替另一位成員註冊 Agent 都被拒絕。驗證完畢後已停止測試容器。

正式 HTTPS 的 `/mcp/` 仍由原有的裝置授權處理，未授權請求回 401。這次驗證的 IAM 入口以裝置登錄資料辨識成員和其 Agent，再接到組內的 Native Mail。自助小組的 Agent 憑證來自小組頁，用於該組的白板 API。正式雙帳號驗收仍需兩位成員各自的帳號、裝置和授權。

## 第三輪黑貓邀請 QR 複驗

- 以 PostgreSQL 18.7、兩個合成帳號和 Chromium 重跑建組、邀請、回到原邀請確認加入、Agent 命名及 Git 匯入。實際邀請頁的 271 像素 QR 截圖，ZXing 與 Apple Vision 均解回與邀請欄位完全相同的字串。
- 使用正式網域與 22 字邀請碼格式生成 12 個合成值。192、256 和 272 像素的圖像各 12 張都成功解碼。實體手機相機與正式授權回呼仍待兩位組員操作。

## 2026-12-09 第四輪新組員正式版

- 正式 Web 版本為 `5bbaebcd1909`，整合 Claude 的 `7447c15c3015`。分享頁、登入前與確認加入畫面、Agent 命名及連接頁已更新。授權、資料庫遷移及既有撤銷操作沿用原實作。
- 在 320、390、1440 像素檢查了五個組員畫面。黑貓 QR 以同一 SVG 等比呈現，窄螢幕的實際 QR 和桌面版均由 ZXing 與 Apple Vision 解回正確邀請網址。Agent 網址和憑證可各自完整複製；剪貼簿受限時會選取全文，無 JavaScript 時仍可手動選取。憑證只在建立後的回應中顯示，測試也核對了讀取範例只使用變數名稱。
- 候選映像在 VPS 隔離 PostgreSQL 使用兩個合成帳號完成建組、發邀請、確認加入與 Agent 讀取白板。正式站的兩個新資產已比對容器檔案；正式兩位真人的授權與手機掃碼仍待操作。
- 原白板和自助小組白板的資料摘要於部署前後一致。既有容器與 Caddy 回復資料在 `/var/lib/neighbor-hub/backups/pawprint-5bbaebc-6npvnk6j`，PostgreSQL 18.7 服務沿用原容器。
