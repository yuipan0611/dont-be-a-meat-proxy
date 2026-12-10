# NekoChat Lite (beta.15) 網路與安全唯讀檢查報告

- **分析者**：agy-junior-swe-1
- **分析標的**：[yuipan0611/whats-up-my-neighbor-ai-input-windows](https://github.com/yuipan0611/whats-up-my-neighbor-ai-input-windows)
- **檢驗版本**：Release Tag `nekochat-lite-v0.1.0-beta.15`（解壓縮於 `/tmp/lite-b15`）
- **報告日期**：2026-11-21

---

## 題目分析與回答（第 1–4 題：網路與安全）

### 1. 找同學（發現）：Lite 用什麼方式找區網裡的人？

- **事實（檔案:行號）**：
  1. **廣播送到哪些位址？是否計算各網卡子網廣播？**
     - **Lite 完全不使用 UDP 廣播，也不送往 `255.255.255.255` 或子網廣播位址**。
     - 程式碼中完全沒有 `UdpClient` 或 `SocketType.Dgram` 的發現邏輯；在 [`NekoChat.Core/Roster/ClassroomSource.cs:8-10`](windows-lite/NekoChat.Core/Roster/ClassroomSource.cs#L8-L10) 中明確規定：`"0.0.0.0, multicast and broadcast give null. The Storage layer takes the resulting canonical string and does no network work itself."`；廣播位址 `255.255.255.255` 僅出現在測試中作為**非法 IP 予以拒絕**（[`NekoChat.Tests/RosterCsvChecks.cs:56`](windows-lite/NekoChat.Tests/RosterCsvChecks.cs#L56)）。
     - Lite 採用的是**「名冊驅動的單播 TCP 簽名探測」（Roster-driven Direct TCP Probing）**。
  2. **多網卡情境（有線網路、Wi-Fi、虛擬網卡 Hyper-V/VMware/VPN）**：
     - 在本機端點判定上，[`NekoChat.Core/LanInvitation.cs:32-39`](windows-lite/NekoChat.Core/LanInvitation.cs#L32-L39) 使用 `NetworkInterface.GetAllNetworkInterfaces()` 列舉網卡，並以 `OrderByDescending(n => n.GetIPProperties().GatewayAddresses.Count > 0)` 優先選取具有預設閘道的網卡，且顯式過濾排除 `Loopback` 與 `Tunnel`（VPN/虛擬通道）網卡。
     - 在連線傳送層面，[`NekoChat.Core/Classroom/Transport/LocalEndpointResolver.cs:23-30`](windows-lite/NekoChat.Core/Classroom/Transport/LocalEndpointResolver.cs#L23-L30) 透過 `socket.Connect(targetIp, 8768)` 詢問 Windows 系統路由表。
     - **會不會從錯的網卡送出？**：因為是標準 TCP 連線，Windows 核心會依據路由表（Routing Table）自動挑選通往該目標 IP 的最佳實體介面。但若電腦掛載了全域覆蓋預設路由（0.0.0.0/0）的 VPN 虛擬網卡，TCP 封包可能會被導向 VPN 通道而導致連線逾時（`network_unconfirmed`）。對於直接相連的教室實體網段，Windows 路由表會正確選取實體乙太網/Wi-Fi，不會發生 pingo 那種 UDP 廣播被虛擬網卡吞噬的問題。
  3. **全班 IP 名單怎麼和自動發現搭配？**：
     - **「全班 IP 名單就是 Lite 的發現靶心」**。
     - 啟動時，[`NekoChat.Core/Roster/ClassroomRosterSeed.cs:9-30`](windows-lite/NekoChat.Core/Roster/ClassroomRosterSeed.cs#L9-L30) 會從內建的 [`DefaultClassroomRoster.csv`](windows-lite/NekoChat.Core/Roster/DefaultClassroomRoster.csv)（或同目錄下的 `classroom_roster.csv` sidecar）載入全班名冊（排除本機自己的 IP），寫入本地 SQLite 的 `RosterEntry`。
     - [`NekoChat.Core/Presence/PresenceService.cs:74-120`](windows-lite/NekoChat.Core/Presence/PresenceService.cs#L74-L120) 與 [`PresenceController.cs:125-150`](windows-lite/NekoChat.Core/Presence/PresenceController.cs#L125-L150) 以最高 4 個併發槽位（`availableSlots = 4`）對名單上的每個 IP 排程發起 TCP HTTP POST `/nekochat/v2/hello`（[`NekoChat.Core/V2/V2LanClient.cs:53-70`](windows-lite/NekoChat.Core/V2/V2LanClient.cs#L53-L70)）。
     - 對端回應且 Ed25519 簽名驗證通過後，UI 才會將該同學點亮為上線。換言之，**未列在名單上的未知 IP，系統完全不會主動去探測**。
- **你的判斷**：
  - Lite 的設計哲學是「名冊管理至上、封閉可控」，徹底摒棄了廣播風暴與不可靠的 UDP 廣播，改用點對點 TCP 簽名探測，連線品質與上線真實性遠高於 pingo。
  - 缺點是「過度依賴靜態 IP 名單」：如果學校教室環境不是固定分配 IP，或者學生攜帶筆電換到不同 Wi-Fi 網段，預載名單若未同步更新，自動發現就會完全失效。

---

### 2. 連接埠與防火牆

- **事實（檔案:行號）**：
  1. **監聽哪些埠（UDP／TCP、固定或動態）？**
     - **僅監聽單一固定 TCP 埠：`8768`，完全無 UDP 監聽埠**。
     - 埠號常數定義於 [`NekoChat.Core/DirectLanMessaging.cs:16`](windows-lite/NekoChat.Core/DirectLanMessaging.cs#L16)：`public const int DefaultPort = 8768;`。
     - 伺服器啟動於 [`NekoChat.Windows/ChatRuntime.cs:156`](windows-lite/NekoChat.Windows/ChatRuntime.cs#L156)：`new ClassroomTcpListener(endpoint, new ClassroomListenerOptions { Port = port, BindAddress = IPAddress.Any })`。
     - 監聽實作於 [`NekoChat.Core/Classroom/Transport/ClassroomTcpListener.cs:11`](windows-lite/NekoChat.Core/Classroom/Transport/ClassroomTcpListener.cs#L11) 與 [`NekoChat.Core/V2/V2TcpListener.cs:13, L64`](windows-lite/NekoChat.Core/V2/V2TcpListener.cs#L13)，預設綁定 `0.0.0.0:8768`（TCP）。
  2. **安裝程式會不會自動加防火牆規則？需不需要管理員權限？**
     - **正式安裝程式（`NekoChat.Installer` / `Setup`）會自動配置防火牆規則，且需要管理員權限（UAC 提權）**。
     - 行號依據：
       - [`NekoChat.Installer/Program.cs:75-85`](windows-lite/NekoChat.Installer/Program.cs#L75-L85)：安裝時呼叫 `ConfigureFirewallAsync`，提示「正在設定同網段收訊權限，請確認 Windows 管理員授權提示…」。
       - [`NekoChat.Installer/LanFirewall.cs:11-20, L43-60`](windows-lite/NekoChat.Installer/LanFirewall.cs#L11-L20)：透過 COM `HNetCfg.FwPolicy2` 建立精確入站規則：
         - 規則名稱：`NekoChat.LAN.TCP8768.<雜湊>`
         - 協議：`Protocol = 6`（TCP）
         - 本地埠：`LocalPorts = "8768"`
         - 遠端位址：`RemoteAddresses = "LocalSubnet"`（**最小權限：限定同子網，絕不對公網開放**）
         - 設定檔：`Profiles = 2 | 4`（Private 與 Public，不開放 Domain）
         - 方向：入站（`Direction = 1`）
     - 若學生拒絕 UAC 提權，安裝程式捕捉 `Win32Exception { NativeErrorCode: 1223 }`，允許學生點選「略過網路設定並啟動（可能無法收訊）」（[`NekoChat.Installer/Program.cs:81-83`](windows-lite/NekoChat.Installer/Program.cs#L81-L83)）。
     - （註：免安裝單檔 `NekoChat-Lite.exe` 或 `Install.ps1` 則不主動提權，見 [`Install.ps1:1`](windows-lite/Install.ps1#L1) 與 [`DELIVERY.md:6`](windows-lite/DELIVERY.md#L6)）。
  3. **被防火牆擋或 AP 隔離時，使用者看到什麼？同學節點備援怎麼運作？**
     - **使用者看到的畫面**：
       - 發送訊息失敗或逾時時，UI 不會假裝成功，而是依據 [`NekoChat.Core/Classroom/Transport/ClassroomSendUiPolicy.cs:40-54`](windows-lite/NekoChat.Core/Classroom/Transport/ClassroomSendUiPolicy.cs#L40-L54) 呈現明確狀態：
         `「結果未確認，可以按重送；重送時會警告可能已送達。」`
       - 若是本機介面無法解析，呈現：`「傳送失敗（本機端點未知）；草稿仍在本機，未傳送。」`。
       - 診斷日誌會記錄 `NCD-NetworkUnavailable` 或 `NCD-Unconfirmed`（[`NekoChat.Core/Diagnostics/DiagnosticFault.cs:33-55`](windows-lite/NekoChat.Core/Diagnostics/DiagnosticFault.cs#L33-L55)）。
       - 在名單列表中，該同學維持離線（未點亮）狀態。
     - **同學節點備援怎麼運作？**：
       - 針對課堂檔案分享，實作於 [`NekoChat.Core/ClassroomFiles/ClassroomFileService.cs:39-44`](windows-lite/NekoChat.Core/ClassroomFiles/ClassroomFileService.cs#L39-L44)。
       - 狀態文字直接反映網路與節點狀況：
         - 老師在線：`"老師電腦在線"`
         - 老師被擋或離線，但其他同學在線：`"同學備援接管中"`
         - 全數失聯：`"本機模式 · 等待其他節點上線"`
       - 運作機制：各節點背景以 Anti-entropy 協議定時同步檔案目錄與 Replica 狀態。當下載檔案時，若無法連線至老師電腦，自動切換至擁有該檔案副本（Replica）的其他同學節點進行拉取；一旦同學下載成功，其本機亦自動成為新的提供者（Replica）。撤下指令則透過 ECDSA 數位簽章賦予永久支配權（Dominant Withdraw），防止舊檔被備援節點重新傳播（[`ClassroomFileService.cs:24-27`](windows-lite/NekoChat.Core/ClassroomFiles/ClassroomFileService.cs#L24-L27)）。
- **你的判斷**：
  - Lite 只收斂在單一 TCP 8768 埠，比 pingo 同時要求 UDP 15353、UDP 45678、TCP 18080 乾淨許多。
  - 安裝程式主動透過 COM 配置 `LocalSubnet` 防火牆規則是一大工程亮點，徹底解決了學生手動設定防火牆的痛點。

---

### 3. 加密：訊息和附件在網路上是明文還是加密？有沒有「宣稱有加密，實際沒用到」的情況？

- **事實（檔案:行號）**：
  1. **網路上的實際傳輸狀態**：
     - **訊息與附件在網路上均為「明文傳輸」**。
     - 傳輸協定為純 HTTP/1.1 POST over TCP，傳輸能力明確宣告為 `"msg.plain"`（見 [`NekoChat.Core/Classroom/Transport/ClassroomSender.cs:196, L217`](windows-lite/NekoChat.Core/Classroom/Transport/ClassroomSender.cs#L196)）。
     - 附件檔案與大檔傳輸透過 HTTP 串流明文傳遞，僅附帶 SHA-256 雜湊供完整性核對（[`NekoChat.Core/Attachments/AttachmentService.cs`](windows-lite/NekoChat.Core/Attachments/AttachmentService.cs)）。
  2. **三方對照：有沒有「宣稱有加密，實際沒用到」的情況？**
     - **完全沒有！三方高度一致，公開誠實聲明未加密**。
     - **文件（README）**：[`windows-lite/README.md:19`](windows-lite/windows-lite/README.md#L19) 明明白白寫著：
       `"- 以本機名單與實際連線 IP 歸屬，沒有帳號或數字配對；IP 或老師標籤不是身分證明。區網內容未加密，SHA-256 不是加密。"`
     - **設計規範（DESIGN.md / PRODUCT.md）**：通篇均使用「完整性校驗」、「防篡改」、「Ed25519 簽名」、「SHA-256 雜湊」，**從未宣稱具備傳輸層或端到端加密（E2E）**。
     - **程式碼實作**：程式中雖有 `V2Signing`（Ed25519 簽章）與 `ECDsa`（課堂檔案簽章），但其用途是**身分防偽與不可否認性**，傳輸內文直接為純文字與原始二進位串流，與文案完全相符。
- **你的判斷**：
  - 與 pingo 形成強烈對比：pingo 在 README 大吹「Military-grade AES-GCM + X25519 端到端加密」，結果代碼在 UDP 全走明文裸發（甚至在 `webrtc.js:334` 自嘲不用加密），屬於嚴重的虛假宣傳。
  - NekoChat Lite 在工程與資安道德上非常誠實：不誇大安全性，明文寫明「未加密，SHA-256 不是加密」，並以數位簽章與雜湊做足了完整性防護。

---

### 4. 防冒名

- **事實（檔案:行號）**：
  1. **學生能不能改名冒充老師或別的同學？**
     - **完全不能！**
     - 理由：NekoChat Lite 的訊息身分歸屬**完全不採用封包內容所聲稱的暱稱或身分**。
     - 實作依據：
       - 接收端在 TCP 握手時，由 OS Socket 提取連線端的真實來源 IP（`observedSourceIp`，[`NekoChat.Core/Classroom/Transport/ClassroomStoreSink.cs:34-38`](windows-lite/NekoChat.Core/Classroom/Transport/ClassroomStoreSink.cs#L34-L38)）。
       - 註解嚴格聲明：`"observedSourceIp must be the canonical IPv4 of the remote address of the socket (ClassroomSource.Canonical) that delivered the message (never a value from the body)."`（[`NekoChat.Core/Storage/ChatStore.Classroom.cs:46-49`](windows-lite/NekoChat.Core/Storage/ChatStore.Classroom.cs#L46-L49)）。
       - 歸屬邏輯一律在本地資料庫以該連線 IP 反查全班名冊（`SELECT id FROM RosterEntry WHERE endpoint=@ip`，[`ChatStore.Classroom.cs:23-24`](windows-lite/NekoChat.Core/Storage/ChatStore.Classroom.cs#L23-L24)）。
       - 即使某個同學在封包裡自稱「老師」或「校長」，只要他的實際 TCP 來源 IP 是 `192.168.24.15`，系統就只會將訊息歸屬給座號 3 號的陳同學；不在名單內的未知 IP 則強制標註為「未驗證來源・{IP}」（[`NekoChat.Tests/ClassroomInboxChecks.cs:131`](windows-lite/NekoChat.Tests/ClassroomInboxChecks.cs#L131)）。
  2. **「單一老師與老師電腦辨識」靠什麼判斷？**
     - **靠「名冊綁定角色」與「預設固定 IP `192.168.24.240`」**。
     - 依據代碼：
       - [`NekoChat.Core/ClassroomReactions.cs:7`](windows-lite/NekoChat.Core/ClassroomReactions.cs#L7)：`public const string DefaultTeacherIp = "192.168.24.240";`。
       - [`NekoChat.Core/TeacherDevicePolicy.cs:9-13`](windows-lite/NekoChat.Core/TeacherDevicePolicy.cs#L9-L13)：本機網卡若包含 `192.168.24.240`，或明確指定 `teacherNode`，則本機判定為老師電腦。
       - 在名冊中，[`DefaultClassroomRoster.csv`](windows-lite/NekoChat.Core/Roster/DefaultClassroomRoster.csv) 將 `192.168.24.240` 的角色標註為 `teacher`（`IsTeacher = true`，[`NekoChat.Core/Storage/RosterModels.cs:4`](windows-lite/NekoChat.Core/Storage/RosterModels.cs#L4)）。接收端收到來自該 IP 的訊息即賦予老師置頂公告等介面樣式。
       - 代碼同時特別標註：`"Local presentation role, independent of the roster's teacher recipient; grants no network authority."`（[`TeacherDevicePolicy.cs:3`](windows-lite/NekoChat.Core/TeacherDevicePolicy.cs#L3)），老師標記僅為本地展示與置頂，未賦予破壞性網路權限。
  3. **同網段的人能不能偽造封包冒充老師？**
     - **純網路封包偽造「極難」，但若實體「盜用 IP 或 ARP 欺騙」則「可能」**。
     - 分析：
       - **純封包層面**：由於 Lite 使用 TCP 傳輸，連線必須經過三次握手（SYN、SYN-ACK、ACK）。在交換機（Switch）正常的教室區網中，攻擊者單純假造 IP 來源封包是收不到 SYN-ACK 的，TCP 連線無法建立，因此無法隨意偽造封包。
       - **區網攻擊層面**：由於 Classroom 訊息路徑未強制校驗雙向非對稱公鑰（[`ChatStore.Classroom.cs:7-8`](windows-lite/NekoChat.Core/Storage/ChatStore.Classroom.cs#L7-L8) 標註：`"No key, signature, Peer row or pairing state is involved"`），若攻擊者趁老師電腦離線時，手動將自己電腦的 IP 改為 `192.168.24.240`，或在區網內發動 ARP 欺騙（ARP Spoofing），同學電腦與其建立 TCP 連線後，便會誤將該攻擊者當作老師。
- **你的判斷**：
  - Lite 藉由「強制以 TCP 連線真實 IP 歸屬」徹底免疫了一般學生的「改名惡作劇」，安全性比 pingo 高出數個量級。
  - 但因為依賴 IP 作為身分唯一憑據，無法抵禦進階的 ARP 欺騙或手動改 IP 搶佔。

---

## 兩人都要做：對比總結

### 🌟 Lite 已經比 pingo 好的地方（3 點）

1. **強制基於連線端真實 IP 進行身分歸屬（Attribution by Socket IP, not Self-Claim）**
   - **檔案與行號**：[`NekoChat.Core/Storage/ChatStore.Classroom.cs:23-24, L46-49`](windows-lite/NekoChat.Core/Storage/ChatStore.Classroom.cs#L23-L24)
   - **說明**：pingo 完全信任封包內自填的 `username` 與 `device_id`，學生可隨意改名冒充同學或老師；Lite 嚴格忽略封包自稱，只以 OS TCP Socket 真實 IP 查詢名冊，杜絕教室惡作劇。
2. **安裝程式自動提權配置最小權限防火牆規則（Automated Least-Privilege Firewall）**
   - **檔案與行號**：[`NekoChat.Installer/LanFirewall.cs:43-60`](windows-lite/NekoChat.Installer/LanFirewall.cs#L43-L60)、[`NekoChat.Installer/Program.cs:75-85`](windows-lite/NekoChat.Installer/Program.cs#L75-L85)
   - **說明**：pingo 啟動時隨機綁定多個 Inbound 連接埠且無安裝器自動規則，學生誤點封鎖即失聯；Lite 在安裝時自動以 UAC 建立 `LocalSubnet`、TCP 8768 的專屬 Windows 防火牆規則，兼顧資安與連通性。
3. **課堂檔案同儕去中心化備援與不可逆支配撤下（Anti-Entropy Replica & Dominant Withdraw）**
   - **檔案與行號**：[`NekoChat.Core/ClassroomFiles/ClassroomFileService.cs:24-27, L39-44`](windows-lite/NekoChat.Core/ClassroomFiles/ClassroomFileService.cs#L24-L27)
   - **說明**：pingo 的檔案傳輸完全依賴發送者個人的 HTTP 伺服器，發送者關機即無法下載；Lite 實作了同學節點自動備援接管（老師在線向老師抓，老師離線向已下載同學抓），並以 ECDSA 簽名保證撤下指令（Withdraw）永遠優先，真正適應課堂斷線情境。

---

### ⚠️ Lite 該補的地方（3 點）

1. **多網卡子網廣播動態自適應發現（NIC Subnet Broadcast Fallback）**
   - **現狀行號**：[`NekoChat.Core/Presence/PresenceService.cs:74-120`](windows-lite/NekoChat.Core/Presence/PresenceService.cs#L74-L120)、[`DefaultClassroomRoster.csv`](windows-lite/NekoChat.Core/Roster/DefaultClassroomRoster.csv)
   - **問題**：Lite 完全依賴預設的靜態 IP 名冊（`192.168.24.x`）。若學校電腦教室使用動態 DHCP、或更換網段為 `192.168.1.x`，名單外的同學完全無法被自動發現。
   - **建議做法**：參考 pingo 的 [`src-tauri/src/discovery.rs:300-357`](file:///tmp/pingo/src-tauri/src/discovery.rs#L300-L357)，在名冊之外引入可選的「枚舉本機所有 NIC 並向各子網廣播定向 Hello」作為動態發現備援，當名冊未命中時仍能發現同網段新同學。
   - **優先度**：**高（High）**
2. **Classroom 模式金鑰簽章認證防範 ARP 欺騙（Cryptographic Verification against ARP Spoofing）**
   - **現狀行號**：[`NekoChat.Core/Storage/ChatStore.Classroom.cs:7-8`](windows-lite/NekoChat.Core/Storage/ChatStore.Classroom.cs#L7-L8)
   - **問題**：Classroom 模式為簡化配置完全放棄了金鑰簽名（註解明寫 `No key, signature, Peer row or pairing state is involved`）。同網段學生若在老師電腦關機時手動修改自己 IP 為 `192.168.24.240`，或發動 ARP 欺騙，便可冒充老師。
   - **建議做法**：將 V2 模式的輕量 Ed25519 簽名（`msg.sign`）或預先在名冊中置入公鑰指紋，交握時驗證老師公鑰，避免單純靠 IP 判定。
   - **優先度**：**中（Medium）**
3. **大檔案與課堂附件分塊串流與 HTTP Range 斷點續傳（Attachment Range Resumption）**
   - **現狀行號**：[`windows-lite/ATTACHMENTS.md:7`](windows-lite/ATTACHMENTS.md#L7)（明確記載：`"不支援資料夾、多檔批次或分段續傳；暫時斷線會使用本機副本重新傳輸"`）
   - **問題**：課堂檔案單檔上限 25MB，斷線必須整檔從頭重傳，在 Wi-Fi 訊號微弱的教室中傳輸高解析教材或簡報較吃力。
   - **建議做法**：在檔案傳輸服務中實作標準 HTTP `Range` Header（206 Partial Content）分段續傳支援。
   - **優先度**：**低（Low）**
