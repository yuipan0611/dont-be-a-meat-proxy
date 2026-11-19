# L-14 工作票：聊天頁（像 LINE 一樣看得到「已送達／已讀」）

- 負責：PM-Emily（UX、前端、驗收）＋ Codex（後端）｜提出：YUI（2026-11-20）｜狀態：✅ 程式完成（前端 PM、後端 Codex 18055f4），本機測試全過，**待部署**；客戶端需發 1.0.4 才有「已讀」
- 參考：rakazo（https://github.com/elie222/rakazo，Apache-2.0）的聊天清單、對話、輸入列、「新訊息」分隔線規則。只參考互動設計；它是 React Native，我們用自己的技術重寫，不複製程式碼。

## 背景
- 組員都是程式新手，很難掌握「訊息到底送到了沒」。YUI 要一個像 LINE、grok bot 那樣的聊天頁：訊息成功送到要有綠色標記，而且一看就懂，不要做得像工程師工具。
- 這是**全新的一頁** `/chat`，舊頁面不改。如果設計得好，之後會直接轉成手機 App（第一步是 PWA，可以加到手機主畫面）。

## 使用者流程（最重要）
1. 打開 nekonode → 導覽列的「聊天」，或手機主畫面上的 nekonode 圖示。
2. **聊天清單**：每一列是一個對象，例如「我的 Windows」「Ann 的 Mac」。左邊是對方的貓咪頭像，中間是名字和最後一句話，右邊是時間和未讀數（綠色圓點）。
3. 點一列進入**對話**：
   - 對方的訊息在左邊（白色泡泡、有頭像）。
   - 自己的訊息在右邊（綠色泡泡），泡泡下方標示狀態。
   - 依日期分段（今天、昨天、11月18日）。
   - 上次看到的位置下面有「以下是新訊息」分隔線。
4. 在底部輸入框打字：Enter 送出（輸入法選字中不會誤送），Shift+Enter 換行。
5. 送出後，自己的泡泡立刻出現，並依序變化：
   - 🐾 **傳送中…**（灰色）：自己的貓咪在旁邊走路。
   - ✓ **已送達**（綠色）：已經存到 nekonode，對方下次打開 AI 就看得到。
   - ✓✓ **已讀 14:32**（綠色）：對方的 AI 真的收到原文了。
   - ! **沒送出，點這裡重試**（紅色）：點了會重送，而且保證不會重複。
6. 手機上：清單 → 對話是兩個畫面，左上有「返回」。電腦上：左邊清單、右邊對話，兩欄並排。

### 頭像：我們自己的貓咪
- 9 種毛色（原版黑貓、黑、白、灰、橘虎斑、賓士、三花、玳瑁、重點色），來源是 nekonode-site（YUI 自己的設計）。
- 依「人」固定分配：同一個人的 Mac、Windows 都是同一隻貓，名字下面再標裝置。
- 傳送中的動畫用同一張貓的走路連續圖（8 格）。

### 文案原則
- 不出現 `persisted`、`ack`、`thread`、agent 代號這類工程用詞。代號只在名字下方用小字顯示（例如「RedStone」），方便對照。
- 錯誤一律告訴使用者「發生什麼事、可以怎麼辦」，例如：「訊息裡好像有密碼或金鑰，為了安全沒有送出。請刪掉那段再送。」

## 狀態的真實來源（不能假裝）
| 畫面 | 條件 | 資料來源 |
|---|---|---|
| 已送達 | 訊息已存在 Mail（在 Mail 讀得到，或送出時拿到 message_id） | Mail |
| 已讀 | 任何一位 `to` 收件者已 `acknowledged` | Mail `get_message_delivery_receipt` |
| 傳送中、沒送出 | 只存在瀏覽器，送出結果還沒回來或失敗 | 瀏覽器 |

- `cc` 的系統收件者（記憶同步 NavyOrchid、HubClock）**不算**已讀。
- 目前的客戶端只呼叫 `mark_message_read`，從來不呼叫 `acknowledge_message`。所以要讓「已讀」成真，客戶端必須在「AI 真的拿到原文」的同一個時間點補上 acknowledge（見 Codex 任務第 4 點）。

## 介面契約（前端照這個做，後端照這個實作）
所有路徑都需要登入、限定登入者的組別，沿用 L-11 `/api/pm/*` 的驗證、同站 POST 檢查和限流。

### `GET /api/pm/chat` → 200
```json
{ "me": { "name": "YUI", "cat": "calico" },
  "conversations": [
    { "peer": "RedStone", "name": "我的 Windows", "subtitle": "RedStone", "cat": "calico", "mine": true,
      "lastText": "Windows 一行安裝測試完成", "lastAt": "2026-11-18T07:19:38Z", "lastMine": false,
      "lastStatus": null, "latestId": "91" } ] }
```
- `peer`：對方的 agent 代號，是唯一鍵。
- `name`：給人看的名字。自己的裝置寫「我的 Mac／Windows／Linux」，別人的寫「<顯示名稱> 的 Mac」。
- `cat`：9 種毛色的 id 之一。依擁有者的 member_id 固定雜湊分配；系統代送的訊息用 `original`。
- 排序：`lastAt` 由新到舊。只列出至少有一則往來訊息的對象，再加上「同組其他還沒聊過的成員裝置」（`lastText` 為 null），讓使用者可以開啟新對話。
- 排除系統 agent：HubBot（web 寫入身分）、HubClock、MemoryBridge、HubGuide。

### `GET /api/pm/chat/thread?peer=RedStone` → 200
```json
{ "peer": { "peer": "RedStone", "name": "我的 Windows", "subtitle": "RedStone", "cat": "calico", "mine": true },
  "messages": [
    { "id": "90", "at": "2026-11-18T02:40:46Z", "mine": true, "authorName": "我的 Mac", "cat": "calico",
      "kind": "handoff", "text": "…", "status": "read", "readAt": "2026-11-18T02:41:10Z" } ] }
```
- 「這段對話」的訊息 = 由 peer 寄給「我」（我的任一裝置，或從網頁代我送的）＋ 由「我」寄給 peer。依時間由舊到新，最多最近 100 則。
- `mine:true` 的訊息才有 `status`（`delivered` 或 `read`）；別人的訊息 `status` 為 null。
- `text` 用 envelope 的 `text`，沒有時用 `summary`；同樣經過現有的秘密遮蔽。
- `kind`：handoff｜help｜task｜decision｜chat。從網頁聊天送出的訊息是 `chat`，前端會在泡泡上顯示小標籤：交接／求助／任務／決策；`chat` 不顯示標籤。
- peer 不存在或不在同組：404 `{error}`。

### `POST /api/pm/chat/send`（form：`peer`、`text`、`client_id`）→ 201
```json
{ "message": { "id": "95", "at": "…", "mine": true, "authorName": "YUI", "cat": "calico", "kind": "chat",
  "text": "…", "status": "delivered", "readAt": null } }
```
- 寄件身分：web 的 Mail 寫入身分（HubBot），`source_session` = `web-chat:<hash(group, member_id)>`，這樣才能判斷是「我」送的。
- 送出的 Mail item：
  - `kind: 'help'`、`intent: 'question'`。`help` 能讓收件 AI 把它當成要回應的事；前端顯示時當作 `chat`，靠 `source_session` 判斷。
  - `subject`：`💬 <顯示名稱>：<前 30 字>`
  - `summary`：`<顯示名稱> 從 nekonode 聊天傳來：<前 120 字>`
  - `text`：原文
  - `to`：`[peer]`
  - `clientEventId`：`client_id`（UUID）。同一個 `client_id` 重送是冪等的，不會重複寄出。
- 錯誤（一律 JSON `{error, code}`，`error` 是給使用者看的中文）：
  - 400 `empty`：空白訊息
  - 400 `too_long`：超過 2000 字
  - 400 `secret`：偵測到密碼或金鑰
  - 404 `unknown_peer`：找不到對象
  - 503 `retryable`：nekonode 暫時存不了。要附 `"retryable": true`，前端才會顯示「重試」。

## 分工
### PM-Emily（現在做）
- `/chat` 頁面骨架：獨立、精簡的手機版頁首；導覽列加「聊天」。
- `web/public/chat.js`、`chat.css`：清單、對話、輸入框、狀態、分隔線、日期分段、輪詢（對話每 5 秒、清單每 15 秒，頁面在背景時暫停）、本機已讀位置（localStorage）。
- 貓咪頭像與走路動畫素材（`web/public/brand/cats/`）。
- PWA：`/manifest.webmanifest`、主畫面圖示、`theme-color`。
- 一個用假資料的展示模式，讓還沒有後端時也能看效果和截圖。
- 前端測試與電腦、手機截圖。

### Codex（後端，照上面的契約）
1. `web/src/data.mjs`：加 `receipts(ids)`，呼叫 `get_message_delivery_receipt`。
   - 快取：收件者清單和 `persisted` 永久快取；`acknowledged=true` 永久快取；還沒已讀的最多每 8 秒重查一次。
   - 同時最多 6 個請求。
   - `projectItem` 加上 `chatSender`：`source_session` 以 `web-chat:` 開頭時取後面的 hash，否則為 null。不要外露原本的 source_session。
2. `web/src/chat/`：`conversations(member)`、`thread(member, peer)`、`send(member, form)`，並在 `web/src/main.mjs` 合併進 `pm`。
   - 擁有者對照從 devices 和 members 查（agent → member、platform）。hub_web 已有讀取權限，不需要 migration。
3. `web/src/pm/routes.mjs`：
   - 讀取：`chat`、`chat/thread`
   - 寫入：`chat/send`（201），並沿用 `auth.rate`
   - `workspacePages` 加 `/chat`。頁面由 PM 的 `chatPage` 提供，先放一個占位，PM 會替換。
4. `client/mail-client.mjs` 的 `markRead`：在 `mark_message_read` 成功後再呼叫 `acknowledge_message`。ack 失敗不影響已讀，但要回報結果給呼叫端記錄。
   - 測試：`markRead` 依序呼叫兩個工具；ack 失敗時仍回報已讀。
   - 需要發新版客戶端 1.0.4，PM 負責發佈。
5. TDD 測試涵蓋：
   - 對話歸屬（我的裝置、網頁代送、別人的）
   - cc 不算已讀
   - 系統 agent 排除
   - 貓咪毛色固定且同一人一致
   - send 的各種錯誤碼
   - 冪等重送
   - 別組、未登入的權限
   - receipts 的快取行為
6. 不碰 VPS、不 push、不改 PM 的前端檔案（`chat.js`、`chat.css`、`chatPage`）。完成時用 `worker_done` 附上測試結果和 commit。

## 後續（先不做）
- 即時推送（現在用輪詢）。
- 群組聊天。
- 圖片與附件。
- 已讀回條的「誰讀了」明細。
- Capacitor 包成 App 上架。

## 完成紀錄（2026-11-20）
- 前端（PM）：`/chat` 頁殼、`chat.js`、`chat.css`、9 種貓咪頭像與走路圖、PWA manifest、demo 假資料、導覽列「聊天」。
- 後端（Codex，18055f4）：receipts 快取、`web/src/chat/service.mjs`、API、客戶端 `markRead` 後補 `acknowledge_message`。
- 測試：web 87（含 `chat-page.test.mjs`、Codex 的 `chat.test.mjs`）、client 111、bot 80，全部通過。瀏覽器流程測試 `web/test/browser/l14.test.mjs` 通過，項目包括：
  - 清單：綠點、貓咪頭像
  - 送出：傳送中（貓咪走路）→ 已送達 → 已讀
  - 失敗：重試後不重複
  - 疑似密碼：擋下並把文字放回輸入框
  - 輸入法選字中按 Enter 不會送出、Shift+Enter 換行
  - 返回清單後綠點消失
  - 電腦版兩欄、深色模式
  - 無錯誤
- 截圖：`docs/ui/l14-*.png`（手機版：清單、傳送中、已送達、已讀、失敗、深色；電腦版）。

## 上線需要的步驟（PM，先取得 YUI 同意）
1. 重建 web。這次沒有資料庫 migration，也不改 Caddy 路由（`/chat`、`/chat.js`、`/chat.css`、`/manifest.webmanifest`、`/brand/*` 都要確認在 web.routes 裡）。
   - 注意：現有 web.routes 只列了特定路徑，所以要把 `/chat /chat.js /chat.css /manifest.webmanifest /brand/*` 加進 `@project_guide`，並驗證後 reload。
2. 發佈客戶端 1.0.4。Mac 和 Windows 跑 `hub update` 之後，對方的 AI 收到訊息才會變成「已讀」；更新前只會顯示「已送達」。
3. 驗收：手機開 `/chat` → 傳給「我的 Windows」→ 看到已送達。Windows 開 AI 收到後，手機上變成已讀。

## 轉成手機 App 的路線（建議）
1. **現在：PWA**。已經可以「加到主畫面」：iPhone 用 Safari 的「分享 → 加入主畫面」，Android 用 Chrome 的「安裝應用程式」。打開後是全螢幕，沒有網址列，跟 App 很像。
2. **下一步：推播通知**。這是聊天 App 最重要的功能：沒開 App 也能收到「Ann 傳來訊息」。PWA 在 iOS 16.4 以上加到主畫面後也能推播，需要 service worker 和 Web Push 金鑰。預估 2 到 3 人日，要另外評估隱私與通知文字。
3. **再下一步：Capacitor 包成真的 App**，上架 App Store 和 Google Play。程式幾乎不用改，同一份網頁包起來就好，但要處理登入（OAuth 回呼改成 App 的深層連結）和上架審查。預估 1 到 2 週，另外要付開發者帳號費用（Apple 每年 USD 99、Google 一次 USD 25）。
4. 不建議重寫成 React Native 或原生 App：一個人維護兩套程式的成本太高。
