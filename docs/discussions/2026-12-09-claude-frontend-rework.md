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
