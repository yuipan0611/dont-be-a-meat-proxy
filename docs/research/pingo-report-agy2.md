# pingo vs NekoChat Lite 比較研究報告（agy-junior-swe-2）

- 負責題目：第 1、6、7、8、9 題
- 分析對象：[vbmcoder/pingo](https://github.com/vbmcoder/pingo)
- 參考專案：NekoChat Lite（教室內網 Windows 聊天工具，beta.13）、nekonode 聊天頁（L-14）
- 分析時間：2026-11-20

---

## 第 1 題：定位、維護狀況、最後 commit、star 數、授權

### 事實（附檔案路徑:行號）
1. **一句話定位與解決問題**：
   - `README.md:10-12`："PINGO is a secure, peer-to-peer (P2P) desktop messaging application built with modern technologies. It enables users to communicate directly with each other over a local network (LAN) or the internet with end-to-end encryption, file transfers, screen sharing, and instant messaging capabilities."
   - GitHub Repo description："Lan to Lan communication software"。
   - **解決問題**：解決區域網路（LAN）內免中央伺服器環境下的跨裝置即時文字、檔案傳輸、螢幕分享與點對點視訊會議需求。
   - **目標使用者**：注重通訊隱私、希望在同網段免設定伺服器即可直接聊天的桌面端使用者或小型協作團隊。
2. **維護狀況與最後 commit 日期**：
   - 經執行 `git fetch --unshallow && git log` 確認，該 repo 歷史上**僅有唯一 1 筆 commit**：
     - Commit SHA：`9286950b16a3e3c636a2df68d23b27b2de7c9298`
     - Commit 日期：`Thu Feb 26 15:52:23 2026 +0530`（UTC `2026-02-26T10:34:30Z`）
     - Commit 訊息：`"pingo public"`
   - 透過 GitHub API（`https://api.github.com/repos/vbmcoder/pingo`）查詢：自 2026 年 2 月 26 日推送後，無任何後續 commit、Issue 為 0、PR 為 0。
3. **Star 數**：
   - 目前 GitHub Star 數為 **57**（`stargazers_count: 57`，forks: 40，watchers: 57）。
4. **授權（License）**：
   - `README.md:3` 頂部徽章標示為 MIT（`[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)`），但 repo 根目錄及專案中**完全沒有 LICENSE 檔案**。
   - `README.md:618-622` 正文章節寫道：`## 📄 License\nThis project is FREE TO USE`。
   - `package.json:1-31` 與 `src-tauri/Cargo.toml:1-84` 中均未宣告 `license` 欄位。
   - GitHub API 回傳結果：`"license": null`。

### 你的判斷
- 專案狀態屬於**個人一次性代碼傾倒（code dump）後停滯**，從 2026 年 2 月底開源至今近 9 個月無任何維護、更新或社群反饋互動。
- 授權狀態**極度模糊且不正規**：徽章宣稱 MIT 卻未附帶法律條款，正文只寫非正式的「FREE TO USE」，GitHub 也識別為無授權。在商用或衍生修改上有版權不明確的法律風險。

---

## 第 6 題：檔案傳輸

### 事實（附檔案路徑:行號）
1. **支援狀況**：
   - **支援**。前端介面支援傳送圖片、影片與一般檔案附件（`src/pages/chat.jsx:425-465`、`src/hooks/useApp.js:1076-1115`）。
   - 代碼中存在兩套架構：
     - *第一套（未在 UI 啟用）*：`src-tauri/src/file_transfer.rs:1-505`。設計為 WebRTC DataChannel 64KB chunk 分塊傳輸協議，具備 SHA-256 校驗與 `get_missing_chunks` 接口，但前端 `chat.jsx` 未串接此流程。
     - *第二套（實際運作）*：本地 HTTP File Server（`src-tauri/src/file_server.rs:1-314`、`src-tauri/src/commands.rs:1750-1840`）。發送端讀取檔案轉 Base64 存入本地 `shared_files` 資料夾，後端啟動動態 port 的 HTTP 伺服器，將 `{fileId, fileName, port, type}` 包入訊息傳給對方，接收端直接透過 HTTP GET 向發送端的 IP:port 下載。
2. **大小上限**：
   - 前端在單聊與群聊選取檔案處，硬編碼限制上限為 **250 MB**（`src/pages/chat.jsx:349, 430, 515`）：
     `const MAX_SIZE = 250 * 1024 * 1024; // 250 MB`
   - 超過 250 MB 時會阻擋並跳出 Toast：`File too large (... MB). Max 250 MB.`。
3. **中斷後能續傳嗎？**：
   - **目前實際上不能續傳**。
   - 雖然底層 `src-tauri/src/file_transfer.rs:311-325` 和 `src-tauri/src/commands.rs:912` 實作了 WebRTC 分塊傳輸的缺失分塊查詢（`get_missing_chunks`），但前端 UI 實際走的是 HTTP 下載（`src-tauri/src/commands.rs:1785-1810` 中的 `auto_download_file`）。
   - 後端使用 `http_get_bytes(&url)` 一次性將整個檔案下載到記憶體再寫入磁碟，未實作 HTTP Range 分段請求；一旦網路中斷即報錯失敗，下次必須整檔從頭重新下載。

### 你的判斷
- **設計與實作嚴重脫節**：Rust 端雖然寫了結構完整的 WebRTC 64KB chunk 分塊校驗與斷點重傳模組，但前端為了開發快速，直接切換成「本地開 HTTP 伺服器 + HTTP GET 下載」。
- **記憶體崩潰隱患極高**：發送端在傳送時使用 `FileReader.readAsDataURL`（`src/pages/chat.jsx:440`）將整個檔案完整讀入記憶體轉為 Base64 字串，再透過 Tauri IPC 傳給 Rust。250MB 的檔案轉 Base64 會膨脹到約 333MB，連同 IPC 序列化記憶體開銷可能暴增至近 1GB，在低階學生電腦上極容易直接讓 WebView 或前端行程崩潰。

---

## 第 7 題：教室或群組功能

### 事實（附檔案路徑:行號）
1. **群組（Groups）**：
   - **支援基礎自訂群組**。SQLite 資料庫定義了 `groups`、`group_members`、`group_messages` 表（`src-tauri/src/db.rs:153-175`）。使用者可在 UI 點擊 `+ Group` 建立群組並勾選在線好友（`src/pages/chat.jsx:1280-1360`）。
   - 發送機制（`src-tauri/src/commands.rs:1425-1445`）：群聊發送訊息時，並非使用 UDP 廣播，而是由發送端遍歷群組成員，逐向每個人發送 `SignalingMessage::GroupChatMessage` 信令。
2. **廣播（Broadcast）**：
   - **不支援聊天廣播**。
   - 代碼中的 "broadcast" 僅用於：
     1. UDP 局域網節點自動發現（`src-tauri/src/discovery.rs:189-215`，port 15353）。
     2. 上線時個人頭像與資料的 Profile 廣播（`src/hooks/useApp.js:70`）。
     3. Meetings 模組內的 WebRTC 會議狀態廣播（`src/lib/meeting_rtc_api.js:150`）。
     使用者無法發送全員廣播訊息。
3. **管理者（老師）角色**：
   - **無老師角色**。
   - 資料庫 `group_members` 雖有 `role` 欄位（`src-tauri/src/db.rs:161`），群組建立者預設被設為 `"admin"`，受邀者為 `"member"`（`src-tauri/src/commands.rs:1322, 1335`）。
   - 但在前端 UI（`src/pages/chat.jsx:1326`）僅在成員名字旁顯示一個灰底靜態標籤 `<span className="admin-badge">Admin</span>`。代碼中完全**沒有實作任何管理員控制權限**（無法踢人、無法禁言、無法移轉管理員、無特定發言控制）。
4. **公告（Announcements）**：
   - **完全不支援**。專案無公告資料結構與介面功能。
5. **置頂（Pin）**：
   - **聊天訊息與群組/對話列表完全不支援置頂**。
   - 專案內唯一的 Pin 功能位於本機便簽模組（`src/pages/notes.jsx:91`，`src-tauri/src/commands.rs:1255` 中的 `toggle_note_pin`），僅能釘選個人私有筆記，與聊天完全無關。

### 你的判斷
- pingo 是純粹的「平級點對點通訊工具」，完全缺乏針對「教學課堂」或「組織階層」的場景設計。
- 其 Admin 角色僅是視覺標記，完全沒有權限隔離能力；更缺乏 NekoChat Lite 所具備的「單一老師電腦辨識、老師發言強制置頂、全班廣播、公告提醒」等教室關鍵功能。

---

## 第 8 題：資料存在哪裡、匯出與刪除

### 事實（附檔案路徑:行號）
1. **資料存在哪裡（儲存位置與伺服器依賴）**：
   - **完全存於本機（Local-first）**，無中央伺服器儲存。
   - 資料庫位置：使用本機 SQLite 資料庫，路徑為 `dirs::data_local_dir().join("Pingo").join("pingo.db")`（`src-tauri/src/db.rs:77-83`）。
     - Windows：%LOCALAPPDATA%\Pingo\pingo.db
     - macOS：~/Library/Application Support/Pingo/pingo.db
     - Linux：~/.local/share/Pingo/pingo.db
   - 檔案儲存位置：
     - 快取/共享檔案：`Pingo/shared_files/`（`src-tauri/src/file_server.rs:31`）
     - 下載檔案：`Downloads/Pingo/<sender_name>/<type>/`（`src-tauri/src/file_transfer.rs:89-105`、`src-tauri/src/commands.rs:1820-1840`）
2. **資料格式**：
   - 結構化資料：SQLite3 關聯式資料庫檔案（啟用 WAL 模式，`src-tauri/src/db.rs:98`），資料表包含 `messages`、`group_messages`、`files`、`users`、`groups`、`group_members`、`notes` 等。
   - 媒體檔案：以原始二進位檔案依發送者分類存放於硬碟目錄。
3. **匯出（Export）**：
   - **不支援直接匯出聊天對話內容**。
   - 前端唯一的匯出按鈕在 Settings -> Chat Logs 的 `Export JSON`（`src/pages/settings.jsx:174-185, 220`），呼叫 `chatLogger.exportLogsAsJson()`（`src/lib/chatLogger.js:88`），但匯出的是存在 localStorage 的連線與除錯日誌（`pingo_chat_logs`，包含 send/receive/relay/error 事件），並非聊天歷史記錄。
   - 若要備份聊天紀錄，使用者只能手動複製本機的 `pingo.db` 檔案。
4. **刪除（Delete）**：
   - **支援本機多層級刪除**：
     1. 單筆訊息刪除：支援（`src/hooks/useApp.js:1116`，執行 `DELETE FROM messages WHERE id=?1`，`src-tauri/src/db.rs:324`）。
     2. 清空對話：支援（`src/hooks/useApp.js:1121`，執行雙向刪除 `DELETE FROM messages WHERE ...`，`src-tauri/src/db.rs:329`）。
     3. 刪除使用者：支援（`src/pages/settings.jsx:104`，連帶刪除該使用者的所有關聯訊息，`src-tauri/src/db.rs:238`）。
     4. 刪除群組：支援（`src-tauri/src/db.rs:531-535`，CASCADE 刪除群訊息與成員）。
     5. 清除除錯日誌：支援（`src/pages/settings.jsx:170`，`chatLogger.clearLogs()`）。
   - 注意：所有刪除均只在本地 SQLite 執行，不會向對方節點發送撤回或同步刪除指令。

### 你的判斷
- 本地資料儲存結構清晰標準（SQLite WAL），本地隱私與本機刪除控制良好。
- 缺乏對一般使用者友善的「匯出聊天紀錄（HTML/CSV/TXT）」功能；Settings 裡的匯出容易讓人誤以為是匯出聊天記錄，但實際上只是給開發者除錯的連線行為 log。

---

## 第 9 題：新手安裝體驗、管理員權限、防火牆

### 事實（附檔案路徑:行號）
1. **新手同學要做幾步才能開始聊？**：
   - **原始碼編譯（目前現狀）**：極度繁瑣。因 GitHub Releases 無任何打包檔（`curl -s https://api.github.com/repos/vbmcoder/pingo/releases` 返回空陣列 `[]`），新手必須依照 `README.md:80-200` 完成 6 個前置環境安裝：
     1. 安裝 Node.js LTS
     2. 全域安裝 pnpm
     3. 安裝 Rustup (Rust 1.70+) 並重開機
     4. 安裝 Visual Studio C++ Build Tools (含 Windows SDK) 並重開機
     5. 安裝 Edge WebView2 Runtime
     6. 全域安裝 `@tauri-apps/cli`
     接著執行 `pnpm install` 與 `pnpm tauri dev`（編譯需 10~20 分鐘以上）。
   - **若已有執行檔（App 內部 Onboarding）**：
     僅需 **2 步**（`src/App.jsx:55-75, 80-92`）：
     1. 開啟 App，在 `SetupScreen` 輸入姓名（`Enter your name…`）。
     2. 點擊 `Get Started` 按鈕，系統自動建立本地 SQLite、密鑰對並啟動 UDP 廣播，進入主聊天介面，點擊左側自動探索到的同學即可開始聊。
2. **需要管理員權限嗎？**：
   - 原始碼編譯環境：安裝 VS Build Tools 及 Node.js 必須具備 Windows Administrator 權限。
   - 執行時：Tauri 本體為一般桌面使用者程式，寫入 `%LOCALAPPDATA%`，**執行時不強制要求管理員提權**。
3. **防火牆（Firewall）問題**：
   - **極度依賴防火牆放行**。專案在本地監聽多個通訊埠：
     1. UDP 探索廣播：監聽 `0.0.0.0:15353`（`src-tauri/src/discovery.rs:11, 99`）。
     2. UDP 信令通訊：預設監聽 `0.0.0.0:45678`（`src-tauri/src/commands.rs:481`、`src-tauri/src/signaling.rs:314`）。
     3. TCP HTTP 檔案伺服器：隨機動態監聽 `0.0.0.0:<動態port>`（`src-tauri/src/file_server.rs:36`）。
   - 在 Windows 下首次啟動綁定 `0.0.0.0` 時，Windows Defender 防火牆必然跳出警示彈窗。若學生電腦無 Admin 權限或點擊取消：
     - UDP 15353 被擋：完全無法發現區網內同學。
     - UDP 45678 被擋：信令與訊息完全無法收發。
     - HTTP 動態埠被擋：檔案與頭像完全無法下載。
   - 若學校網路啟用「AP 隔離（Client/AP Isolation）」，UDP 廣播與直連封包會被 Wi-Fi 基地台丟棄，導致雙方完全失聯。

### 你的判斷
- 缺乏開箱即用的 Release 安裝檔是當前最大障礙；雖然 App 內部的註冊流程極簡（輸個名字就進去），但**對學校教室網路極不友善**。
- 同時開啟多個 UDP 與 TCP 動態監聽埠，在學校 Windows Defender 嚴格控管與 AP 隔離環境下幾乎寸步難行；一旦被擋缺乏中繼備援機制，使用者體驗會直接假死。

---

## 比較表（第 1、6、7、8、9 題維度）

| 項目 | pingo | NekoChat Lite (beta.13) | nekonode 聊天頁 (L-14) |
| :--- | :--- | :--- | :--- |
| **定位與維護** | 個人開源 LAN P2P 通訊軟體；僅 1 筆 commit，自 2026-02-26 起已無維護；57 Stars；授權標示混亂（無 LICENSE 檔，內文稱 FREE TO USE） | 專為教室內網設計的 Windows 聊天工具；持續迭代維護（目前 beta.13）；有版本控管與授權規範 | 雲端 Hub 協作聊天網頁/PWA；用於 AI 與組員間傳話；隨專案持續維護中 |
| **檔案傳輸** | 支援圖片/影片/檔案；前端硬限制 250 MB；實際走本地 HTTP Server 一次性下載；**不支援斷點續傳**；Base64 傳遞易導致記憶體暴增 | 支援真實附件與課堂檔案；具備同學節點備援機制；支援斷點續傳與圖片縮圖 | 支援附件與訊息傳遞；透過雲端 Hub 轉發與存儲 |
| **群組與教室功能** | 支援平級自訂群組；遍歷單播發送；**無老師角色**；Admin 僅為視覺標記無管理權限；**無公告、無置頂**；無全體廣播 | **具備單一老師電腦辨識與老師角色**；**支援老師發言強制置頂**；支援全班名單與課堂反應表情圖 | 支援組員/AI 間多方對話；以雲端 Hub 房間/頻道為主，無課堂專屬置頂 |
| **資料儲存與刪除** | 本地 SQLite（`pingo.db`）+ 本地磁碟快取；**不支援對話匯出**（僅能匯出除錯日誌 JSON）；**支援本機單筆/全部刪除**（無撤回） | 本地資料庫儲存；**支援手動匯出與本機診斷**；支援本機刪除與封鎖名單 | 雲端 Hub 伺服器存儲；支援歷史記錄同步與狀態查詢 |
| **安裝與網路體驗** | 無預編譯 Release；需從原始碼編譯（依賴 Node+Rust+VS C++，門檻極高）；軟體內只需輸入名字；監聽 UDP 15353、45678 及動態 HTTP 埠，**極易被校園防火牆與 AP 隔離阻斷**且無備援 | Windows 免繁瑣環境相依；針對教室網段與防火牆優化；具備離線待送與節點備援能力 | 免安裝網頁/PWA；只需瀏覽器連線 hub.nekonode.cloud；無區網防火牆與 AP 隔離限制 |

