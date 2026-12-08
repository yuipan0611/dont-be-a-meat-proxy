# vbmcoder/pingo 深入架構分析與 NekoChat Lite / nekonode 對比報告

- **分析者**：agy-junior-swe-1
- **對象**：[vbmcoder/pingo](https://github.com/vbmcoder/pingo)
- **分析方式**：唯讀靜態程式碼深度掃描（以 commit `9286950b16a3` 為基準）
- **報告日期**：2026-11-20

---

## 第一輪問題分析與回答

### 1. 一句話定位
- **事實（附檔案路徑與行號）**：
  - **解決問題與描述**：在無網際網路或無外部雲端伺服器的局域網環境下，提供點對點桌面文字通訊、螢幕共享、語音視訊會議與檔案傳輸（[`README.md` L8-19](pingo/README.md#L8-L19)、[`src-tauri/Cargo.toml` L4](pingo/src-tauri/Cargo.toml#L4)）。
  - **維護狀態與歷史**：整個儲存庫僅有單一歷史 commit `9286950b16a3e3c636a2df68d23b27b2de7c9298`，提交時間為 `2026-02-26 15:52:23 +0530`，commit 訊息為 `pingo public`，作者為 `itgreyphyte <作者 email 略>`。自 2026 年 2 月底發布後，未再有任何更新或維護活動。
  - **社群指標**：截至 2026-11-20，GitHub Star 數為 57，Fork 數為 40，Open Issues 為 0。
  - **授權（License）**：GitHub API 欄位為 `license: null`，專案根目錄下**完全沒有** `LICENSE` 或 `LICENSE.txt` 檔案；雖然在 [`README.md` L3](pingo/README.md#L3) 放置了 MIT 的 shield badge（`[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)`），但該超連結指向的 LICENSE 檔案不存在，法律上屬於未授權或授權不明確之開源專案。
- **你的判斷**：
  - 這是一個典型的「YouTube 教學展示型專案」（對應作者頻道上的「Build Offline LAN Chat Desktop App」教學影片），將寫好的程式碼一次性 dump 出來開源，目前處於完全無人維護的停滯狀態。
  - 目標使用者為需要純區網內部溝通的個人或小型辦公室用戶，並非針對教育或教室協作場景設計。

---

### 2. 架構
- **事實（附檔案路徑與行號）**：
  - **網路拓撲**：純 P2P 局域網架構，完全無中央伺服器或雲端轉發。
    - 節點搜尋使用本機 UDP 廣播（[`src-tauri/src/discovery.rs` L11-13](pingo/src-tauri/src/discovery.rs#L11-L13)）。
    - 訊息信令使用本機 UDP Socket 直連傳送（[`src-tauri/src/signaling.rs` L312-321](pingo/src-tauri/src/signaling.rs#L312-L321)）。
    - 檔案與頭像傳輸使用每個節點自帶的微型 HTTP 伺服器（[`src-tauri/src/file_server.rs` L150-170](pingo/src-tauri/src/file_server.rs#L150-L170)，基於 `tiny_http` 預設監聽 18080 埠）。
    - 視訊會議與螢幕共享使用 WebRTC PeerConnection，透過 UDP 信令交換 SDP 與 ICE Candidate（[`src-tauri/src/signaling.rs` L174-213](pingo/src-tauri/src/signaling.rs#L174-L213)、[`src/lib/webrtc.js` L23-90](pingo/src/lib/webrtc.js#L23-L90)）。
  - **技術棧**：
    - **桌面外殼**：Tauri 2.0（[`package.json` L13](pingo/package.json#L13)、[`src-tauri/Cargo.toml` L17](pingo/src-tauri/Cargo.toml#L17)）。
    - **前端技術**：React 19.1.0（[`package.json` L18](pingo/package.json#L18)）、Vite 7.0.4（[`package.json` L28](pingo/package.json#L28)）、React Router 7.13.0、純 CSS 刻板。
    - **後端技術**：Rust（Tokio 1.x 異步執行緒、rusqlite 0.31 bundled、socket2、tiny_http 0.12、scrap 0.5 螢幕截圖）。
    - **本機資料儲存**：SQLite 3（使用 WAL 模式，[`src-tauri/src/db.rs` L103](pingo/src-tauri/src/db.rs#L103)）。
  - **支援作業系統**：
    - 支援 Windows、macOS、Linux。
    - 後端在 socket 綁定與路徑處理上做了 OS 區隔（例如 [`src-tauri/src/discovery.rs` L289-291](pingo/src-tauri/src/discovery.rs#L289-L291) 非 Windows 系統開啟 `set_reuse_port(true)`；[`src-tauri/src/commands.rs` L1113-1120](pingo/src-tauri/src/commands.rs#L1113-L1120) 依據 `target_os` 選擇使用者 Documents 路徑）。
- **你的判斷**：
  - Tauri 2 + Rust + React 19 的技術組合非常現代，執行檔體積與記憶體開銷遠小於 Electron。
  - 但純 P2P 缺少任何仲裁或中繼點，在學校環境中若遇到網路隔離（如不同 AP、不同 VLAN），系統會直接處於失聯狀態。

---

### 3. 怎麼找到同學
- **事實（附檔案路徑與行號）**：
  - **發現方式**：UDP 多網卡子網廣播（Broadcast）。
    - 廣播連接埠固定為 `15353`（[`src-tauri/src/discovery.rs` L11](pingo/src-tauri/src/discovery.rs#L11)）。
    - 發送頻率為每 3 秒一次（[`src-tauri/src/discovery.rs` L13](pingo/src-tauri/src/discovery.rs#L13)）。
    - 超時判斷為 15 秒未收到廣播即視為離線（[`src-tauri/src/discovery.rs` L12, L218-226](pingo/src-tauri/src/discovery.rs#L12)）。
  - **多網卡處理細節**：
    - 程式使用 `network_interface` crate 列舉本機所有實體與虛擬網卡，計算出各子網的廣播位址（如 `192.168.1.255`），並同時對通用廣播位址 `255.255.255.255` 與各子網廣播位址發送 `MessageType::Hello` 封包（[`src-tauri/src/discovery.rs` L188-212, L300-357](pingo/src-tauri/src/discovery.rs#L188-L212)）。
    - 接收端在收到 Hello 封包時，以 UDP 來源 IP 作為同學的 `ip_address`，記錄其 `device_id`、`username`、`port`、`public_key`（[`src-tauri/src/discovery.rs` L134-167](pingo/src-tauri/src/discovery.rs#L134-L167)）。
  - **換 IP 與跨網段反應**：
    - **換 IP**：當節點 IP 變動時，下一次發出廣播時，對端收到會自動以新的來源 IP 覆蓋舊 IP（[`src-tauri/src/discovery.rs` L155](pingo/src-tauri/src/discovery.rs#L155)），因此在同一網段內可於數秒內自動適應 IP 漂移。
    - **跨網段**：**完全無法使用**。因為標準網路路由器（L3 閘道器）不轉發 UDP 廣播封包；且 pingo 沒有提供 mDNS 跨網段代理、沒有手動輸入同學 IP 的功能，亦無中央註冊點，跨網段或切 VLAN 時無法發現同學。
- **你的判斷**：
  - 「主動計算所有 NIC 子網廣播位址」是 pingo 寫得相當不錯的亮點，能大幅減少在多網卡電腦上廣播走錯介面的問題。
  - 但缺乏「手動指定 IP 名單」或「指定已知節點中繼」的退路，在學校複雜的多網段網路下脆弱性很高。

---

### 4. 傳訊可靠度
- **事實（附檔案路徑與行號）**：
  - **送達回條（Delivery Ack）**：
    - **有支援**。當接收端從 UDP 收到 `SignalingMessage::ChatMessage` 並成功寫入本地 SQLite 後，會主動回送 `SignalingMessage::DeliveryAck`（[`src-tauri/src/commands.rs` L583-591](pingo/src-tauri/src/commands.rs#L583-L591)）。
    - 發送端收到 DeliveryAck 後，會將本地 SQLite 該訊息標記為 `is_delivered = 1`，並更新 UI 打勾狀態（[`src/hooks/useApp.js` L533-557](pingo/src/hooks/useApp.js#L533-L557)）。
  - **已讀回條（Read Ack）**：
    - **無跨網路已讀回條**。本地端雖然有 `mark_message_read` 指令（[`src-tauri/src/commands.rs` L328-341](pingo/src-tauri/src/commands.rs#L328-L341)），但它僅更新本機 SQLite 的 `is_read` 欄位供自己前端顯示，並不會透過網路將已讀狀態通知給傳送方同學。
  - **離線暫存與續送**：
    - **有支援**。
    - 當訊息送出但尚未收到 DeliveryAck 時，該訊息在 SQLite 中維持 `is_delivered = 0`。
    - 當原本離線的同學重新被探索到（`onPeerDiscovered`）時，系統會觸發 `flushPendingMessages`（[`src/hooks/useApp.js` L320-366, L373-380](pingo/src/hooks/useApp.js#L320-L366)），從本地 SQLite 調出未送達訊息（[`src-tauri/src/commands.rs` L352-360](pingo/src-tauri/src/commands.rs#L352-L360)），並以 100ms 間隔循環重發給該同學。
  - **防止重複送出（冪等性 Idempotency）**：
    - **有完整三層防重**：
      1. 發送端維持 `ackedMessagesRef` 快取（Set），已獲 Ack 的訊息在 flush 時會被直接過濾（[`src/hooks/useApp.js` L338, L538-546](pingo/src/hooks/useApp.js#L338)）。
      2. 接收端資料庫層使用 `INSERT OR IGNORE INTO messages (id, ...)`，以 `id` 為 PRIMARY KEY（[`src-tauri/src/db.rs` L246-250](pingo/src-tauri/src/db.rs#L246-L250)），即便 UDP 封包重發也不會重複寫入。
      3. 前端 UI 狀態在接收到新訊息時會用 `prev.find(m => m.id === msg.id)` 做二次檢查（[`src/hooks/useApp.js` L1028-1031](pingo/src/hooks/useApp.js#L1028-L1031)）。
- **你的判斷**：
  - 在 UDP 這種不可靠傳輸協議上，pingo 的送達確認、離線補發和三層防重機制架構設計得很扎實，值得肯定。
  - 但缺乏「已讀回條」，無法讓發送者（如老師）確認對方是否真正看到訊息。

---

### 5. 身分與安全
- **事實（附檔案路徑與行號）**：
  - **身分識別**：
    - 初次啟動時，本機隨機產生 16 位元組（32 位元 hex）隨機字串作為 `device_id`，永久儲存於 SQLite 的 `settings` 資料表中（[`src-tauri/src/commands.rs` L50-58](pingo/src-tauri/src/commands.rs#L50-L58)、[`src-tauri/src/crypto.rs` L267-271](pingo/src-tauri/src/crypto.rs#L267-L271)）。
    - 使用者暱稱預設抓取作業系統主機名稱（`hostname::get()`，[`src-tauri/src/commands.rs` L151-153](pingo/src-tauri/src/commands.rs#L151-L153)），使用者可隨意自訂。
    - 完全沒有密碼、沒有中心帳號、也沒有基於公私鑰的數位簽章認證。
  - **加密機制實況**：
    - **宣傳為假，實際完全明文！**
    - 雖然 README 聲稱具備「AES-GCM 與 X25519 端到端加密」，且後端也寫了 `crypto.rs`（[`src-tauri/src/crypto.rs` L58-220](pingo/src-tauri/src/crypto.rs#L58-L220)）包含 ECDH 金鑰協商與 AES-256-GCM 加解密函式。
    - 但在實際訊息傳遞路徑中，**完全沒有使用加密**：
      - 前端 WebRTC 代碼直接標註：`content, // plain text – LAN only, no encryption needed`（[`src/lib/webrtc.js` L334](pingo/src/lib/webrtc.js#L334)）。
      - 核心傳訊後端指令 `relay_chat_message`（[`src-tauri/src/commands.rs` L1041-1057](pingo/src-tauri/src/commands.rs#L1041-L1057)）直接將原始明文 content 放入 `SignalingMessage::ChatMessage`，以 JSON 字串裸發到 UDP Socket。
      - HTTP 檔案伺服器亦為純 HTTP，無 TLS 加密（[`src-tauri/src/file_server.rs` L150-170](pingo/src-tauri/src/file_server.rs#L150-L170)）。
  - **同網段冒充與竊聽**：
    - **竊聽**：任何在同一網段的同學或第三方開啟 Wireshark 抓取 UDP 15353/15354 封包，即可直接看見所有使用者的明文訊息內容、帳號名稱、裝置 ID 與附件下載連結。
    - **冒充**：雖然後端信令層有做簡單防禦（若已記錄某 peer_id 的 IP，拒絕來自不同 IP 的該 id 封包，[`src-tauri/src/signaling.rs` L432-441](pingo/src-tauri/src/signaling.rs#L432-L441)）；但因封包均無數位簽章，惡意使用者只要在該 peer 上線前搶先廣播該 `device_id`，或是隨機偽造 `device_id` 並取名為老師或特定同學，即可肆意冒名發言。
- **你的判斷**：
  - 身分與安全方面存在嚴重的「虛假宣傳」與安全漏洞，加密模組僅停留在單元測試，生產鏈路完全裸奔。
  - 在教室環境下，學生若發現通訊全明文，極易引發網路窺探、惡意冒充發言或惡作劇。

---

### 6. 檔案傳輸
- **事實（附檔案路徑與行號）**：
  - **支援情況**：支援圖片、影片與一般檔案傳輸。
  - **檔案大小上限**：前端限制為 **250 MB**（[`src/pages/chat.jsx` L431-435](pingo/src/pages/chat.jsx#L431-L435) `const MAX_SIZE = 250 * 1024 * 1024; // 250 MB`）。
  - **傳輸架構**：
    - 發送端選取檔案後，前端使用 `FileReader.readAsDataURL(file)` 將檔案**全量轉成 Base64 字串**（[`src/pages/chat.jsx` L448-475](pingo/src/pages/chat.jsx#L448-L475)）。
    - 透過 Tauri IPC 呼叫後端 `store_shared_file`，在發送端本地儲存為實體檔案（[`src-tauri/src/file_server.rs` L42-82](pingo/src-tauri/src/file_server.rs#L42-L82)）。
    - 發送端透過 UDP 信令將檔案中繼資料（`{ fileId, fileName, port, type }`）送給接收端。
    - 接收端直接向發送端的 HTTP 伺服器（預設 port 18080）發送 HTTP GET 請求下載檔案。
  - **中斷續傳能力**：
    - **完全不支援中斷續傳**。
    - 後端內建的 HTTP 檔案伺服器（[`src-tauri/src/file_server.rs` L200-250](pingo/src-tauri/src/file_server.rs#L200-L250)）未實作 HTTP `Range` Header 解析，每次下載均以 `tiny_http::Response::from_data(data)` 一次性回傳全檔，下載中斷只能全數重來。
    - （註：`src-tauri/src/file_transfer.rs` 雖然寫了基於 WebRTC 的 64KB chunk 分塊傳輸與校驗邏輯，但在實際 UI 中完全未被啟用，屬於廢棄代碼）。
- **你的判斷**：
  - 將 250MB 的大檔案在前端用 Base64 轉換是極差的做法，會產生超過 330MB 的字串常駐於記憶體並通過 IPC 傳遞，極易造成低配電腦的 WebView 畫面凍結或 OOM 崩潰。
  - 無 Range 續傳支援，在 Wi-Fi 訊號不穩定的教室中傳送百兆課堂教材失敗率極高。

---

### 7. 教室或群組功能
- **事實（附檔案路徑與行號）**：
  - **群組功能**：有基本多人群組（[`src-tauri/src/db.rs` L153-172](pingo/src-tauri/src/db.rs#L153-L172)）。群組由發起者勾選好友建立，發送訊息時發送端在本地循序將 UDP 訊息傳送給所有群組成員（[`src-tauri/src/commands.rs` L1250-1310](pingo/src-tauri/src/commands.rs#L1250-L1310)）。
  - **廣播功能**：無專門的公告/廣播機制（除非手動將全班加入同一個大群組）。
  - **管理者與角色（老師）**：**完全沒有**。資料庫的 `group_members` 雖有 `role` 欄位（預設為 `'member'`），但程式中沒有任何權限檢查邏輯，也沒有「老師」或「管理員」的專屬標記。
  - **公告與置頂**：
    - 聊天對話中**沒有任何置頂或公告功能**。
    - 整個專案中唯一的「Pin / 置頂」是出現在獨立的個人便利貼筆記功能（[`src/pages/notes.jsx` L33, L91](pingo/src/pages/notes.jsx#L33) `togglePin(note.id)`），與聊天訊息毫無關係。
- **你的判斷**：
  - 缺乏教室管理功能。沒有老師身分驗證、沒有公告置頂、沒有全班廣播頻道、沒有禁言或防惡意刷屏機制，無法滿足現代課堂互動的需求。

---

### 8. 資料存在哪裡
- **事實（附檔案路徑與行號）**：
  - **儲存位置**：100% 儲存於本機端，無任何雲端備份或伺服器集中儲存。
  - **儲存格式與路徑**：
    - SQLite 3 資料庫，檔名為 `pingo.db`，開啟 WAL 模式與索引最佳化（[`src-tauri/src/db.rs` L76-82, L103-109](pingo/src-tauri/src/db.rs#L76-L82)）。
    - 本機路徑為各 OS 的 Local App Data 目錄（Windows 位於 `%LOCALAPPDATA%\Pingo\pingo.db`，macOS 位於 `~/Library/Application Support/Pingo/pingo.db`）。
    - 接收的實體附件則儲存於使用者目錄的 `Documents/Pingo/downloads/`（[`src-tauri/src/commands.rs` L1829-1835](pingo/src-tauri/src/commands.rs#L1829-L1835)）。
  - **刪除功能**：支援。提供單則訊息刪除（`delete_message`，[`src-tauri/src/db.rs` L323](pingo/src-tauri/src/db.rs#L323)）與清空特定對象的所有紀錄（`delete_all_messages_with_peer`，[`src-tauri/src/db.rs` L327](pingo/src-tauri/src/db.rs#L327)）。
  - **匯出功能**：
    - **不支援聊天對話紀錄匯出**。
    - 設定頁面中唯一的「Export JSON」按鈕（[`src/pages/settings.jsx` L174-185](pingo/src/pages/settings.jsx#L174-L185)）僅用於匯出前端偵錯日誌（`chatLogger.exportLogsAsJson()`，記錄 send/receive/relay/ack 網路事件），並未提供匯出聊天訊息文字或 SQLite 備份的功能。
- **你的判斷**：
  - 本地 SQLite WAL 的設計很規矩，索引建構齊全，查詢效能很好。
  - 但缺乏對話紀錄匯出功能，對課堂講義整理或對話存證不便。

---

### 9. 安裝體驗
- **事實（附檔案路徑與行號）**：
  - **新手操作步驟**：
    - 步驟數極低（開箱即用）。打開程式後即自動於背景完成初始化：自動產生 device_id、抓取本機電腦名稱為預設暱稱、啟動 UDP 廣播與信令（[`src-tauri/src/commands.rs` L114-178](pingo/src-tauri/src/commands.rs#L114-L178)）。
    - 使用者完全不需註冊帳號、不需填寫信箱或輸入密碼，開啟應用程式直接進入聊天畫面。
  - **管理員權限**：一般執行不需要 Administrator 權限。
  - **防火牆限制（關鍵門檻）**：
    - **強烈依賴防火牆入站（Inbound）放行**。
    - 程式在啟動時同時要求綁定並監聽三個入站連接埠：
      1. UDP 15353（節點發現廣播監聽埠）
      2. UDP 浮動埠（信令與傳訊接收埠，約 15354）
      3. TCP 18080（HTTP 檔案伺服器監聽埠）
    - 在 Windows 環境下，首次開啟必然觸發「Windows Defender 防火牆已封鎖此應用程式的某些功能」對話框。若學生點選「取消」，或學校網域預設策略封鎖了未授權的 UDP/TCP 入站埠，該學生的電腦將**無法被其他人發現、無法收到任何訊息、且無法下載任何檔案**。
- **你的判斷**：
  - 零設定（Zero-config）的體驗對學生非常友善。
  - 但需要同時監聽多個固定與浮動連接埠，在受嚴密資安管控的教室電腦上，防火牆彈窗會是最大阻礙。

---

### 10. 最值得我們抄的 3 件事 和 最不該學的 3 件事

#### 🌟 最值得抄的 3 件事
1. **多網卡子網廣播位址精確枚舉（NIC Subnet Broadcast Enumeration）**
   - **理由**：傳統區網聊天軟體只發送封包到 `255.255.255.255`，但在多網卡（如教室電腦同時有乙太網、Wi-Fi、或虛擬機器網卡）的情況下，作業系統路由表常會將廣播導向錯誤的介面。pingo 使用 `network-interface` crate 枚舉所有網卡，精確算出每個子網的定向廣播位址並同時發送（[`src-tauri/src/discovery.rs` L300-357](pingo/src-tauri/src/discovery.rs#L300-L357)），能大幅提升節點發現成功率。
   - **對應 NekoChat Lite 功能**：`全班 IP 名單 / 區網節點搜尋與發現（Discovery）`。
2. **內建輕量本機 HTTP 伺服器傳輸附件架構（Embedded HTTP File Server）**
   - **理由**：pingo 原本企圖在 WebRTC 寫分塊傳檔協議（`file_transfer.rs`），最後實務上放棄並全面切換為內建 `tiny_http` 伺服器。實務證明在區網環境中，直接用本機 HTTP 伺服器提供靜態檔案讓對端下載，比維護複雜的 P2P 自訂分塊協定與重傳狀態機要穩定許多，且能直接與現代 WebView/瀏覽器原生渲染對接。
   - **對應 NekoChat Lite 功能**：`真實附件與課堂檔案（File Attachments）`（但我們應改進其記憶體讀取與加入續傳支援）。
3. **送達回條與本機離線佇列的去重保證（DeliveryAck + INSERT OR IGNORE 冪等機制）**
   - **理由**：不以「封包已送出」當作送達，而是等待對端確實寫入 DB 後回送 `DeliveryAck`；未收到則保留在離線佇列，待節點上線時批次補發，並在發送端 Set 快取、資料庫 PRIMARY KEY 與接收端前端做三層去重（[`src-tauri/src/commands.rs` L583-591](pingo/src-tauri/src/commands.rs#L583-L591)、[`src-tauri/src/db.rs` L246](pingo/src-tauri/src/db.rs#L246)）。
   - **對應 NekoChat Lite 功能**：`離線待送續傳、送達定位（Offline Queue & Delivery Tracking）`。

#### ⚠️ 最不該學的 3 件事
1. **虛假的端到端加密（宣傳 E2E 但代碼全明文）**
   - **理由**：README 宣稱有 AES-GCM/X25519 加密，但代碼在前端直接註記 `// plain text – LAN only, no encryption needed`（[`src/lib/webrtc.js` L334](pingo/src/lib/webrtc.js#L334)），傳輸層全是裸 JSON。這是嚴重的誠信與資安負債，教室內任何學生用 Wireshark 就能即時側錄全班對話。
   - **對應 NekoChat Lite 功能**：`身分與通訊安全 / 隱私防護`。
2. **大檔案全量轉 Base64 載入記憶體且無 Range 斷點續傳**
   - **理由**：pingo 將高達 250MB 的檔案全部在前端轉為 Base64 字串塞進記憶體（膨脹至 330MB+），再透過 IPC 傳給後端寫入硬碟（[`src/pages/chat.jsx` L448-475](pingo/src/pages/chat.jsx#L448-L475)），極度消耗記憶體且容易崩潰；且 HTTP 伺服器完全不支援 `Range` 續傳，大檔中斷必須重頭下載。
   - **對應 NekoChat Lite 功能**：`真實附件與課堂檔案（檔案串流與中斷續傳）`。
3. **完全無身分防偽機制與無教室角色階層（無老師角色、無置頂、無公告）**
   - **理由**：任何人均可隨機產生 ID、隨意改名，且 UDP 封包無簽章驗證，學生可以輕易偽造他人身分發言；缺乏老師電腦辨識、無置頂公告、無封鎖機制。在無紀律約束的真實教室環境中會迅速退化為搗亂工具。
   - **對應 NekoChat Lite 功能**：`老師置頂、單一老師與老師電腦辨識、封鎖與本機刪除`。

---

## 綜合對比矩陣

| 評估項目 | pingo | NekoChat Lite (beta.13) | nekonode 聊天頁 (L-14) |
| :--- | :--- | :--- | :--- |
| **定位與目標場景** | 純區網 P2P 桌面通訊（辦公/個人） | **教室專用 Windows 師生協作互動** | 跨組員 AI 協作與訊息傳遞 |
| **架構模型** | 純區網 P2P（無中央伺服器） | **區網 P2P + 同學節點備援機制** | 雲端 Hub 集中式轉發（hub.nekonode.cloud） |
| **技術棧** | Tauri 2 (Rust) + React 19 | Windows 原生應用 / 專用客戶端 | 網頁 Web / PWA |
| **節點發現機制** | UDP 多網卡子網廣播 (Port 15353) | **區網廣播 + 全班 IP 名單維護** | 雲端 Hub 註冊與在線清單 |
| **身分與角色** | 隨機 ID、隨意暱稱、無權限無角色 | **單一老師辨識、老師置頂、學生名冊** | 雲端帳號/Token、AI 角色與組員映射 |
| **通訊安全與加密** | **完全明文裸發**（宣傳 E2E 但代碼未接） | 教室封閉網域防護、防冒名、本機封鎖 | HTTPS / WSS 傳輸加密、雲端鑑權 |
| **傳訊可靠度** | 送達回條 (DeliveryAck) + 離線重送（**無已讀**） | **送達回條 + 已讀定位 + 離線待送續傳** | 伺服器端送達與已讀狀態同步 |
| **檔案傳輸架構** | 本機 HTTP (上限 250MB，Base64/無續傳) | **真實課堂附件傳輸、支援斷點續傳與同儕備援** | 雲端物件存儲轉發與分享 |
| **教室特化功能** | 無（無置頂、無公告、無課堂反應） | **老師置頂、課堂反應貓咪圖、本機診斷匯出** | 團隊任務對話流、AI 脈絡回條 |
| **安裝與網路門檻** | 免註冊開箱即用，**但依賴防火牆 Inbound** | 專為 Windows 教室環境優化與配置 | 瀏覽器直接開啟，無防火牆 Port 限制 |
