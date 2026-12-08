# NekoChat Lite 唯讀檢查報告（agy-junior-swe-2）

- 負責題目：第 5–8 題（可靠度、檔案、資料）及「兩人都要做」
- 對象：[whats-up-my-neighbor-ai-input-windows](https://github.com/yuipan0611/whats-up-my-neighbor-ai-input-windows)，tag `nekochat-lite-v0.1.0-beta.15`（commit `50d5f90f98ba3d4cf87afad8ebbc8c154a8f5218`）
- 本地只讀路徑：`/tmp/lite-b15`
- 日期：2026-11-21

---

## 第 5 題：送達與已讀

### 事實（檔案:行號）
1. **送達回條是在對方「收到」還是「寫進儲存」之後才回？**
   - **是在「寫進儲存」成功之後才回**。
   - 程式碼位置：`windows-lite/NekoChat.Core/Classroom/Transport/ClassroomStoreSink.cs:38, 53-61`
     - 接收端在收到訊息封包時，於第 38 行先執行 `result = _store.ReceiveClassroomMessage(sourceIp, incoming, stillCurrent);`，進入 SQLite 事務完成本地資料庫寫入。
     - 只有當寫入儲存成功（`result is ClassroomStored stored` 或 `ClassroomDuplicate`）後，才會在第 57 行透過 `ClassroomPacketWriter.MessageAck("stored", request.MessageId!, ...)` 組裝 ACK 封包並回傳 HTTP 200。
     - 若資料庫寫入過程發生任何異常，會在第 40–47 行被 catch 記錄失敗並直接拋出錯誤，**絕不**提前回送確認。
2. **已讀會不會跨機器回傳給送出的人？**
   - **會跨機器回傳**（具備完整的端對端已讀回條機制，且有視窗焦點與視線防護）。
   - 完整流程與行號：
     1. **接收端視線判定**：`windows-lite/NekoChat.Core/Storage/ChatStore.Classroom.cs:424-445`（`MarkClassroomVisibleRead`）。嚴格檢查視窗必須處於焦點狀態、未最小化且畫面已渲染就緒（`context.WindowActive && !context.Minimized && context.ViewportReady`），才會將本地訊息標記為 `localReadAt`。
     2. **寫入待送回條佇列**：同事務中，若已讀回條策略開啟（`policy.Enabled`），在第 440 行寫入 `ClassroomReceiptOutbox` 資料表。
     3. **跨機器背景送出**：`windows-lite/NekoChat.Core/Classroom/Transport/ClassroomReceiptService.cs:20, 248` 與 `ClassroomSender.cs:496`（`SendReceiptAsync`）。服務定時輪詢佇列，向原始發送端發起 HTTP 請求，將 `SignedV2Receipt` 或 `Receipt` 封包跨網路傳回。
     4. **發送端更新遠端已讀狀態**：原始發送端的 `ClassroomStoreSink.cs:101-120`（`OnReceiptAsync`）收到已讀回條後，呼叫 `ChatStore.Classroom.cs:403`（`ApplyClassroomReceipt`），將本地對應訊息更新 `remoteReadAt = now`，UI 隨即顯示對方已讀。

### 你的判斷
- 送達機制嚴格貫徹「Commit-then-ACK」，避免了傳統記憶體快取先回 ACK 卻因當機導致訊息遺失的虛假送達問題。
- 已讀機制設計極為嚴謹，並非「收到就已讀」或「載入就已讀」，而是真正等學生將視窗置頂且畫面可見才標記，並且已讀回條具備斷線重試機制，能可靠跨主機回傳。

---

## 第 6 題：離線補送與防重複

### 事實（檔案:行號）
1. **「離線待送續傳」的流程**：
   - **存在哪裡**：
     - 存在本地 SQLite 資料庫的 `ClassroomOutbox` 與 `ClassroomAttempt` 兩張表中（`windows-lite/NekoChat.Core/Storage/ChatStore.Outbox.cs:10-25`）。
   - **什麼時候重送**：
     - 由背景背景任務 `ClassroomOutbox.cs:64-115`（`RunAsync`）透過 `PeriodicTimer` 每 250ms 檢查一次；當訊息狀態為 `queued` 且 `nextAttemptUtc <= now` 時發起重送。
     - 此外，系統掛載了 Windows 網路變更監聽事件（`NetworkChange.NetworkAvailabilityChanged` 與 `NetworkAddressChanged`，見 `ClassroomOutbox.cs:51-58`），一旦檢測到網路卡恢復或 IP 變更，立即調用 `Wake()` 喚醒 Outbox 進行重傳。
   - **間隔多久**：
     - 採用指數退避演算法（`ChatStore.Outbox.cs:130`）：
       `int seconds = row.Failures switch { 0 => 1, 1 => 2, 2 => 4, 3 => 8, 4 => 16, _ => 30 };`
       失敗第 0 次等 1 秒，第 1 次等 2 秒，第 2 次等 4 秒，第 3 次等 8 秒，第 4 次等 16 秒，之後固定每隔 30 秒重試一次。
   - **有沒有上限**：
     - 在 `ChatStore.Outbox.cs:130-135` 與 `ClassroomOutbox.cs:165` 中，只要錯誤為可重試類型（`IsRetryable` 包含 `network_error`、`timeout`、`transient` 等），狀態會保持為 `queued` 並持續以 30 秒間隔**無限重試**，直到網路暢通成功送達，或使用者手動按下取消（`CancelOutbox`）為止。
2. **重送會不會讓對方看到兩則？有沒有訊息 ID 加上「已存在就忽略」？**
   - **不會看到兩則**。
   - 程式碼位置：`windows-lite/NekoChat.Core/Storage/ChatStore.Classroom.cs:72-80`
     - 接收端在寫入前，先以 `(principal, direction='incoming', messageId)` 進行查詢（第 74 行）。
     - 若已存在記錄且內容與 SHA 指紋一致，在第 80 行直接回傳 `new ClassroomDuplicate(...)`，不會向資料庫重複插入，亦不重複通知 UI；同時在 `ClassroomStoreSink.cs:63-68` 回應 `MessageAck("duplicate", ...)`，讓發送端標記完成。
     - 若訊息已被本機清空，則會命中 `ClassroomCleared` 表（第 72 行）回傳 `ClassroomClearedDuplicate`，同樣不會被重現。
3. **同學節點代轉時，會不會造成重複？**
   - **不會重複**。
   - 程式碼位置：`windows-lite/NekoChat.Core/Storage/ChatStore.ClassroomFiles.cs:15-20`（課堂檔案多節點同步）與 `ChatStore.Classroom.cs:74-80`（訊息傳播）。
   - 課堂檔案操作在 `MergeClassroomFile` 中以 `(shareId, kind)` 進行查詢，若本機已存在相同記錄則直接忽略（回傳 `false, false`）；訊息傳播亦全部受 `messageId` 唯一性約束保護。

### 你的判斷
- 離線佇列實作非常成熟，真正落盤到 SQLite，程式重開機或當機重啟後佇列依然存在（支援啟動時 `RecoverOutbox`），網路恢復時的即時喚醒機制反應靈敏。
- 冪等性防護非常完備，同時防範了「重送重複」與「使用者刪除後被對端重送死灰復燃」兩種邊界問題。

---

## 第 7 題：附件與課堂檔案

### 事實（檔案:行號）
1. **大小上限是多少？**
   - 單一附件大小上限為 **25 MiB**（`windows-lite/NekoChat.Core/Attachments/AttachmentModels.cs:8`：`public const long MaximumFileBytes = 25L * 1024 * 1024;`）。
   - 通訊錄名單成員自動下載上限為 **5 MiB**（`AttachmentLimits.AutomaticBytes = 5L * 1024 * 1024;`）。
   - 本機附件庫存總容量上限為 **512 MiB**（`AttachmentLimits.StorageBytes = 512L * 1024 * 1024;`）。
2. **是整個檔案讀進記憶體（或轉 Base64），還是串流讀寫？**
   - **完全採用串流讀寫（Stream I/O），絕不轉 Base64**。
   - 發送端處理：`windows-lite/NekoChat.Core/Attachments/AttachmentVault.cs:51-73`（`StageAsync`）。使用 64KB 緩衝區（`byte[] bytes = new byte[65536]`）透過 `FileStream` 邊讀取邊寫入暫存檔，同時利用 `IncrementalHash.CreateHash(HashAlgorithmName.SHA256)` 同步計算雜湊值，記憶體消耗恆定在數十 KB。
   - 接收端處理：`windows-lite/NekoChat.Core/Attachments/AttachmentService.cs:150-165`。下載時以 256KB 分塊（`AttachmentLimits.ChunkBytes = 256 * 1024`）進行串流讀取並寫入磁碟。
3. **中斷後能不能續傳（例如 HTTP Range 或分塊）？**
   - **不能續傳（策略上固定從 0 重來）**。
   - 程式碼位置：`windows-lite/NekoChat.Core/Attachments/AttachmentService.cs:148-150`
     - 雖然傳輸協定支援以 `offset` 與 `count` 分塊請求（`AttachmentService.cs:157`），但代碼明確規定：
       `// Retry always starts at zero. A previous partial file is never advertised as completed.`
       `Vault.Delete(row.File.BlobId);`
     - 一旦下載中途中斷，系統會將未完成的 `.part` 暫存檔整檔刪除，重試時固定從 `offset = 0` 重新開始整檔下載。
4. **接收端存在哪裡？有沒有檢查檔名，避免路徑穿越（例如 `..\`）？**
   - **存在哪裡**：
     - 儲存在本機資料目錄底下的 `attachments/` 資料夾（`AttachmentVault.cs:14`）。
     - 磁碟上的實體檔名為隨機 GUID，格式為 `<BlobId>.bin`（暫存時為 `<BlobId>.bin.part`，見 `AttachmentVault.cs:28, 38`）。
   - **檔名檢查與避免路徑穿越（`..\`）**：
     - **具有極為嚴格的三層防護**：
       1. 檔名合法性檢驗（`AttachmentModels.cs:15-18`，`AttachmentLimits.ValidName`）：嚴格禁止 `.` 與 `..`，禁止含有路徑分隔符號 `/`、`\` 以及 `<>:\"|?*` 等 Windows 禁止字元，長度限制 180 字元內。
       2. 檔名與路徑實體脫鉤（`AttachmentVault.cs:25-32`）：磁碟落檔檔名完全不使用外部傳入的名稱，強制使用隨機生成的 GUID 作為檔名，從根本上杜絕路徑穿越。
       3. 符號連結與 Reparse Point 防護（`AttachmentVault.cs:20-23, 31`）：在存取時主動檢查目錄屬性 `(directory.Attributes & FileAttributes.ReparsePoint) != 0`，防止利用 Windows 符號連結或 Junction 進行捷徑攻擊。

### 你的判斷
- 檔案傳輸的記憶體與安全防護達到了生產級水準，串流處理避開了 pingo 將大檔全部轉成 Base64 塞爆記憶體的嚴重缺點；檔名脫鉤與符號連結檢驗更是徹底杜絕了任意路徑寫入漏洞。
- 稍微可惜的是目前下載策略選擇了「中斷後刪除暫存整檔重抓」，未啟用分塊斷點續傳。

---

## 第 8 題：資料與匯出

### 事實（檔案:行號）
1. **聊天紀錄存在哪裡、什麼格式？**
   - **儲存位置**：存在本地 Windows AppData 目錄：
     `%LOCALAPPDATA%\NekoChat.WindowsLite\nekochat.db`
     （程式碼依據：`windows-lite/NekoChat.Windows/Settings.cs:49` 與 `NekoChat.Core/Storage/ChatStore.cs:9, 28`）。
   - **格式**：SQLite3 關聯式資料庫檔案（啟用 WAL 模式，`PRAGMA journal_mode = WAL`）。包含 `ClassroomMessage`、`ClassroomAttempt`、`ClassroomOutbox`、`ClassroomReceiptOutbox`、`ClassroomCleared`、`AttachmentRecord` 等表格。
2. **「本機刪除」是真的刪除，還是只標記？**
   - **訊息本體是真的刪除，同時留下不含文字的墓碑記號（Tombstone）**。
   - 程式碼位置：`windows-lite/NekoChat.Core/Storage/ChatStore.MessageDeletion.cs:36-47`（`DeleteClassroomMessage`）
     - 執行 `DELETE FROM ClassroomMessage WHERE principal=@p AND localSeq=@seq;`，對話內容、文字及關聯附件引用真正從訊息表中被實體刪除。
     - 若為待送訊息，連帶執行 `DELETE FROM ClassroomOutbox` 與 `DELETE FROM ClassroomAttempt`。
     - 為了防止對方後續若重發這則訊息時又被重新寫入，系統會在 `ClassroomCleared` 表插入一筆墓碑記號（僅含 `principal, direction, messageId, clearedUtc`，**絕不保留聊天文字內容**）。
3. **診斷匯出會不會帶出對話內容或個資？**
   - **完全不會帶出對話內容或個人敏感資料**。
   - 程式碼位置：`windows-lite/NekoChat.Core/Diagnostics/DiagnosticJournal.cs:13-16, 24, 75-85`
     - 診斷日誌類別明確標註 `/// <summary>Metadata only.</summary>`。
     - 記錄事件結構 `DiagnosticEvent` 僅包含：`Sequence, Utc, Session, Version, Stage, Outcome, Code, Category, Severity, Origin, MessageId (UUID), Attempt, ElapsedMs, Count, ExceptionType, Frames`。
     - 內容已徹底過濾：不記錄訊息文字（Text）、不記錄學生或老師姓名（Username）、不記錄通訊錄個資，連 MessageId 也經過正規化僅允許標準 GUID。

### 你的判斷
- 資料架構清晰乾淨，本機 SQLite 管理周全。
- 本機刪除的設計非常巧妙：既真正銷毀了訊息內容，又保留了乾淨的 messageId 墓碑，解決了 P2P 系統中「自己刪除訊息後，對方重試反而把訊息又補回來」的經典難題。
- 診斷匯出高度重視隱私安全，只包含框架代碼呼叫堆疊與純錯誤代碼，學生可放心匯出提供給工程團隊分析。

---

## 兩人都要做：對比 pingo 結論

### 一、Lite 已經比 pingo 好的地方（3 點）

1. **嚴格的「持久化後確認（Commit-then-ACK）」與真機視線已讀（可靠度）**
   - **Lite 實作**：`ClassroomStoreSink.cs:38, 53-61`（對方資料庫事務 Commit 成功才回送 ACK）與 `ChatStore.Classroom.cs:424-445`（視窗置頂且畫面可見才觸發已讀，並經 `ClassroomReceiptService.cs:248` 跨主機回傳）。
   - **對比 pingo**：pingo 缺乏資料庫提交確認機制，且完全沒有已讀跨主機回傳與視線定位。
2. **安全的串流檔案讀寫與路徑脫鉤防護（檔案傳輸與安全）**
   - **Lite 實作**：`AttachmentVault.cs:20-73`。使用 64KB 串流緩衝邊讀邊算 SHA-256，磁碟檔名強制隨機 GUID（`<BlobId>.bin`），嚴格過濾非法路徑字元並封鎖符號連結。
   - **對比 pingo**：pingo 在 `chat.jsx:440` 將最多 250MB 檔案全部轉 Base64 塞進記憶體，容易引發 WebView 崩潰，且 HTTP 檔案伺服器缺乏檔名防護。
3. **完整的離線持久佇列與防重複刪除墓碑（離線與資料維護）**
   - **Lite 實作**：`ClassroomOutbox.cs:64-115`（SQLite 持久佇列 + 網路變更自動喚醒）與 `ChatStore.MessageDeletion.cs:36-47`（實體刪除 + `ClassroomCleared` 墓碑防重送死灰復燃）。
   - **對比 pingo**：pingo 離線訊息依賴手動點擊補發，刪除無墓碑機制，缺乏網路事件驅動的背景引擎。

---

### 二、Lite 該補的地方（3 點）

1. **支援附件傳輸中斷後的「斷點續傳」（優先度：中）**
   - **行號依據**：`windows-lite/NekoChat.Core/Attachments/AttachmentService.cs:148-150`
   - **現狀**：雖然傳輸協定支援 256KB chunk 與 `offset/count`，但目前代碼規定重試一律 `Vault.Delete(row.File.BlobId)` 從 0 開始整檔重抓。
   - **建議做法**：重試時檢查現存 `.part` 檔案大小（須為 256KB 整數倍），將 `offset` 設定為已下載長度進行接續下載，下載完成後再驗證整體 SHA-256，提升課堂大檔在網路抖動時的傳輸效率。

2. **提供聊天紀錄匯出為純文字或 CSV 筆記功能（優先度：低）**
   - **行號依據**：`windows-lite/NekoChat.Windows/ChatWindow.Diagnostics.cs:33-42`
   - **現狀**：目前 UI 唯一的匯出是診斷日誌（ZIP），但該日誌刻意隱藏了所有對話內容以保護隱私；學生或老師若想保存整堂課的討論文字作為課後筆記，目前無 UI 匯出管道。
   - **建議做法**：在對話視窗選單增加「匯出對話紀錄」按鈕，允許使用者將目前課堂對話以 Markdown 或 CSV 格式匯出至本機檔案。

3. **支援多檔案批次選取與佇列傳送（優先度：低）**
   - **行號依據**：`windows-lite/NekoChat.Core/Attachments/AttachmentVault.cs:47`
   - **現狀**：目前每次選取或拖曳僅支援單一檔案（不支援目錄或多檔批次），傳送多個講義需重複操作。
   - **建議做法**：擴充附件選擇介面，支援多檔選取並批次排入 `ClassroomOutbox` 佇列依序發送。

