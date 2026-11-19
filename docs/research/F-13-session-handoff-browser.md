# F-13 研究：讓 agent 借用已登入的瀏覽器 Session（無痛接手登入狀態）

- 研究：PM-Emily｜日期：2026-11-19｜狀態：研究草稿，待 YUI 決定方向
- 來源：ego(lite) 的機制（YUI 提供的技術拆解）＋公開資料查證（見文末來源）

## 1. 要解什麼問題
整個 nekonode 專案裡，agent 操作瀏覽器時一直卡在同一關：**登入、2FA、CAPTCHA 都要 YUI 親手做**（Discord 建伺服器、Google Cloud 設定、GitHub 授權都是）。這功能的目標是：讓 agent 直接「接手」使用者已經登入好的狀態，去操作 Gmail、Google、Discord、Notion 等需要登入的網站，不用每次打擾人。這也接上 YUI 之前說的「像 grok bot 那樣能在瀏覽器裡幫忙動手」的產品方向。

## 2. 「Session」到底是什麼（搬移時要搬哪些）
登入狀態不是單一檔案，是本機四個地方的資料集合：

| 位置 | 存什麼 | 搬移優先級 | 備註 |
|---|---|---|---|
| **Cookies** | 核心登入憑證（Google 的 SID／__Secure-1PSID／3PSID 等） | 極高・必搬 | 高權限 cookie 多半是 `HttpOnly`，網頁 JS 讀不到，要靠 CDP 或擴充套件 API |
| **Local Storage** | 很多 SPA 的 access_token／refresh_token（JWT）、UI 偏好 | 高・常要搬 | 依網域（Origin）隔離 |
| **IndexedDB** | 裝置金鑰、離線資料（WhatsApp/Telegram Web、部分 Passkey） | 中・視站而定 | 通訊軟體不搬就要你重掃 QR |
| **Session Storage** | OAuth 跳轉的 state／PKCE code_verifier、表單進度 | 低・不用搬 | 關分頁即失效 |

Playwright 的 `storageState` 就是在搬前三者。

## 3. ⚠️ 最關鍵的壞消息：Google 正在把這條路封死
三件事直接影響可行性，**在動手前一定要先知道**：

1. **DBSC（裝置綁定 Session）已經在 Windows 正式上線、預設開啟。** Google 2026-04 在 Chrome 146 推出、2026-05-25 起全面鋪開，對個人 Google 帳號也預設開，而且**使用者無法關**。它把高權限 Session cookie 用 TPM／Secure Enclave 的硬體金鑰綁死在這台機器上。**把 cookie 複製到另一台電腦或沙盒，會因為缺少同一把硬體金鑰而被要求重新登入。** macOS 版「即將推出」。→ **對 Google 帳號，單純複製 cookie 的做法壽命有限，而且只會越來越難。**
2. **Windows 的 App-Bound Encryption（ABE，Chrome 127+）。** 第三方直接讀 cookie 檔會被擋。目前公開的繞過法（VoidStealer 用除錯器從 RAM 抓主金鑰等）全是**惡意軟體等級的技術**——防毒／EDR 會把它當成 infostealer 攔截。**我們不做這類繞過。**
3. **這類行為本身就是 infostealer 的特徵。** 去讀 Chrome 的 SQLite cookie 檔、向系統鑰匙圈要解密金鑰、把 `__Secure-1PSID` 搬走——這跟竊密軟體做的事一模一樣。後果：防毒誤判、**Google 風控可能直接鎖帳號**、也可能違反服務條款。

結論：**「扒整份 Chrome Profile」這條路（ego lite 的底層做法）技術上可行但越來越不穩，而且風險高。我不建議當主線。**

## 4. 四條路線比較

| 路線 | 做法 | 優點 | 缺點／風險 | 建議 |
|---|---|---|---|---|
| **A. 擴充套件橋接** | 使用者 Chrome 裝一個極簡 Companion Extension，用官方合法的 `chrome.cookies.getAll()`＋讀 localStorage，透過 Native Messaging／本機 WebSocket 把選定網域的 Session 傳給 Playwright `storageState` | 100% 跨平台、不碰系統底層、不觸發安全警報；使用者可精準勾選「只同步某幾個網域」；最穩 | 要做一個擴充套件＋橋接；仍受 DBSC 影響（Google 帳號） | **推薦（搬 Session 的話選這個）** |
| **B. 直接驅動使用者的真瀏覽器（CDP attach）** | 不搬任何東西。用 `chromium.connectOverCDP()` 連上使用者正在用、已登入的 Chrome，agent 直接在真瀏覽器裡操作 | 完全不碰 cookie 檔／鑰匙圈；沒有搬移＝沒有 DBSC 問題；最乾淨 | 要佔用使用者的瀏覽器（或獨立 profile＋`--remote-debugging-port`）；Chrome M144+ 對 `chrome://inspect` 開的除錯有相容性變動，要測；同一 user-data-dir 不能兩個 Chrome 同時開 | **最推薦（技術上最乾淨）** |
| **C. 開源解密庫** | 用 `rookie`（Rust，有 Python 綁定 `rookiepy`）或 `browser_cookie3`（Python）讀本機 Chrome cookie，注入 Playwright／CDP | 現成、不用自己寫 SQLite＋AES 解密 | 會碰鑰匙圈（macOS 跳授權視窗）、Windows 要管理員權限且遇 ABE、session cookie 關瀏覽器就失效、infostealer 疑慮、DBSC | 只當**讀碼參考**，不建議當產品主線 |
| **D. 改 Chromium / Electron** | 繼承 Chromium 的 `os_crypt`／`importer` 架構，做自己的 Space＋重簽 cookie（ego lite 本體的做法） | 體驗最接近 ego | 工程量巨大、要維護 Chromium 分支、同樣有 ABE／DBSC／風控問題 | 不建議（投入產出不成比例） |

## 5. 我的建議
**主線走 B（driver 真瀏覽器），需要離線搬移時用 A（擴充套件橋接），完全不碰 C/D 的鑰匙圈扒檔。** 理由：
- nekonode **已經有** Claude in Chrome 和 Codex Computer Use，本來就是在驅動使用者真實、已登入的瀏覽器——這就是 B 的雛形。真正缺的是「讓它更自動、更少打擾人」，不是「把 cookie 搬走」。
- B 和 A 都**不觸發 infostealer 風險、不碰硬體金鑰、不會因 DBSC 直接失效**（B 根本沒搬移；A 是在原機原瀏覽器內合法取用）。
- 對 Google 帳號尤其要走 B/A；DBSC 之下，搬 cookie 到別處會越來越常被踢回登入頁。

## 6. 安全與邊界（產品化前必須定）
這功能本質是「拿高權限登入憑證給自動化用」，風險很高，上線前要先定清楚：
- **只碰使用者自己、在自己機器上、自己同意的帳號。** 每個網域要使用者明確勾選同意（A 的擴充套件天生支援）。預設不碰金融、政府、主要信箱。
- **憑證永遠留在本機**，不進 git、不進 Hub Mail、不上傳 VPS、不進任何記錄檔。（延續本專案「秘密不外流」原則。）
- **不做 ABE 繞過、不從 RAM 抓金鑰、不碰別人或 production 的 Google 憑證。**
- **帳號鎖定風險要告知使用者**：自動化操作可能觸發 Google／平台風控。建議先用低風險、非主要帳號試。
- 法遵：可能違反部分服務的自動化條款，產品對外前要評估。

## 7. 建議的下一步（研究階段，先不動程式）
1. **PoC-B**：在本機用 `connectOverCDP` 連上一個開了 `--remote-debugging-port` 的 Chrome（獨立 profile、手動登入一個測試 Google 帳號），讓 Playwright 讀一頁需登入的內容。驗證 Chrome 現行版本的相容性。**用測試帳號，不用 YUI 主帳號。**
2. **PoC-A**：寫一個最小 Companion Extension，`chrome.cookies.getAll({domain})`＋localStorage，經本機 WebSocket 丟出 `storageState`，注入另一個 Playwright。只同步一個測試網域。
3. 比較 A/B 在 DBSC 開啟的 Google 帳號上的實際表現（會不會被踢回登入）。
4. 產出決策：要不要做、做 A 還是 B、怎麼跟現有 Claude in Chrome／Codex 整合。

以上都先用測試帳號、在本機做，不碰 VPS、不碰 YUI 的正式帳號。等 YUI 看完這份、決定方向，再開正式工作票。

## 來源
- rookie / rookiepy：<https://github.com/thewh1teagle/rookie>、<https://docs.rs/crate/rookie/latest>
- Chrome App-Bound Encryption 與其繞過（malware 等級）：<https://redcanary.com/blog/threat-intelligence/google-chrome-app-bound-encryption/>、<https://cybersecuritynews.com/bypassing-chromes-cookie-protection/>
- DBSC 正式上線（Windows，2026-05，預設開、硬體綁定）：<https://workspaceupdates.googleblog.com/2026/05/prevent-account-takeovers-with-DBSC-now-generally-available-in-the-Chrome-browser-for-Windows.html>、<https://blog.google/security/protecting-cookies-with-device-bound-session-credentials/>、<https://thehackernews.com/2026/04/google-rolls-out-dbsc-in-chrome-146-to.html>
- Playwright 連上既有 Chrome（connectOverCDP、M144+ 變動）：<https://www.browserstack.com/guide/playwright-connect-to-existing-browser>、<https://github.com/microsoft/playwright/issues/40027>
