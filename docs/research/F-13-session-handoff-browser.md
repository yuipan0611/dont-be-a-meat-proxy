# F-13｜從手機操作家中已登入的 Chrome

2026-11-20 · PM-Emily 起草，Codex 查證與本機驗證 · 提案待 YUI 決定

## 1. 使用情境

YUI 在外時，從手機上的 nekonode WebApp 請家中電腦對自己的帳號執行一件事。家中 Chrome 沿用同一份已登入的瀏覽器資料，減少重複登入及確認。第一階段只驗證單人、單台家用 macOS、單一核准網站的唯讀流程。網站要求登入、2FA、CAPTCHA 或重新驗證時，工作暫停，由 YUI 處理。這是個人自用研究，現有 VPS 與正式帳號均未納入實驗。

## 2. Chrome 狀態與保護

| 項目 | 已核對的行為 | 對 F-13 的影響 |
| --- | --- | --- |
| Cookies | 可含登入憑證。網頁 JavaScript 看不到 `HttpOnly` cookie。擴充套件 cookies API 的權限高於頁面 JS，也受主機權限、cookie store 與分區條件限制。 [Chrome cookies API][cookies] | 同一個 context 由 Chrome 照常附帶 cookie。複製 cookie 會形成額外的憑證副本。 |
| Web Storage | `localStorage` 按 origin 隔離，origin 含 scheme、host 和 port。`sessionStorage` 另外受分頁範圍限制。同站子網域不必然共享 localStorage。 [HTML Web Storage 規格][storage] | `storageState` 涵蓋 cookies、localStorage，擷取可選 IndexedDB（Playwright 1.51 起），不含 sessionStorage。登入可能依賴其他狀態。 [Playwright 驗證狀態][pw-auth] · [BrowserContext][pw-context] |
| IndexedDB／裝置金鑰 | 網站可以把應用程式資料保存在 IndexedDB。硬體保護的 DBSC 私鑰與瀏覽器的註冊狀態不在 `storageState` 契約內。 [Playwright BrowserContext][pw-context] · [Chrome DBSC][dbsc] | 讀回 IndexedDB 或在同一台電腦建立另一個 context，均不能推定能刷新已綁定的登入。 |
| Windows ABE | Chrome 127 起先保護 cookies，將加密金鑰繫結 Chrome 應用程式身分。Chromium 有安裝、資料目錄、漫遊等適用條件，Chrome Enterprise 有相關政策。文件中的 ABE 針對 Windows。macOS 的 Keychain 保護是另一機制。 [Google 安全公告][abe] · [Chromium 適用條件][abe-source] · [Chrome Enterprise][chrome-policy] · [Chromium 安全 FAQ][chrome-faq] | 副本讀檔可能拿不到可用的值。用 Chrome 現有分頁操作和存取磁碟密文是兩種路徑。 |
| DBSC 工作方式 | Chrome 每個符合條件的 session 產生金鑰，使用可用的安全硬體保護私鑰。網站以短效 cookie 搭配持有證明更新。複製值有可能在原期限內暫時有效，第三方 cookie、網路及站方 fallback 也會改變觀察結果。 [Chrome DBSC][dbsc] · [Google 安全公告][dbsc-blog] | 剛搬完立刻讀到一頁不足以驗證登入仍可用。B 沿用原 context，預期能走原本的更新流程，仍可能遇到站方重驗或鎖定。 |
| DBSC Windows／Google 帳號 | Google 在 Chrome 146 宣布 Windows 正式可用，Workspace 自 2026-05-25 漸進推出，公告列入個人 Google 帳號。公告範圍內 Workspace 預設開啟，無管理員停用控制或使用者開關。 [Chrome 公告][dbsc-win] · [Workspace 公告][dbsc-ws] | 這是公告涵蓋的 Google 帳號行為。單一裝置、網站及 session 是否真的已註冊仍須查驗。 |
| DBSC macOS／Google 帳號 | 2026-08-24 Chromium 將 macOS 核心 DBSC 設為預設，提交說明其對齊 Finch 100% 配置。2026-11-02 上游另有 Google on macOS launch 提交，將 Google 相關功能預設開啟。4 月公告的「即將推出」已過時。 [macOS 核心變更][dbsc-mac] · [Google on macOS 變更][dbsc-google-mac] | 上游預設與 rollout 證據不能替代本機帳號驗證。F-13 未觀察到本機 Google session 的註冊或續期。 |

## 3. 路線比較

| 路線 | 技術可行性 | 對 YUI 自用情境的判斷 |
| --- | --- | --- |
| **B · 原 Chrome 內操作** | Chrome 136 起，正式版以 `--remote-debugging-port` 或 `--remote-debugging-pipe` 啟動時，須用非預設 user data dir。Chrome for Testing 按官方公告保留測試用途的旗標行為。Chrome 144+ 另提供瀏覽器內啟用與允許連線的方式。Playwright 在 #40027 的 v1.60 修復舊相容性問題，現行 API 支援用瀏覽器 channel 找預設資料目錄的除錯端點。CDP 只適用 Chromium，與 Playwright 原生協定仍有功能差異。 [Chrome 136 公告][cdp-136] · [Chrome 144+ 配置][cdp-144] · [Playwright #40027][cdp-issue] · [Playwright API][pw-cdp] | **首選**。初版用 Chrome 的獨立 user data dir 建一個由 YUI 登入一次的工作瀏覽器。既有日常 profile 的瀏覽器內 attach 另行驗證，須評估無人時的連線確認及權限範圍。 |
| **A · Companion Extension** | `chrome.cookies.getAll` 需 `cookies` 及相符的主機權限。以 domain 篩選可能含子網域，預設查未分區 cookies。頁面 localStorage 與擴充套件本身的儲存區分開。頁面需要在對應 origin 才能讀取其 localStorage。Native Messaging 需裝原生 host、宣告權限及精確 extension ID，依 OS 註冊。Loopback WebSocket 是另一種本機傳輸，須自行驗證對端、處理 MV3 service worker 生命週期。 [Cookies][cookies] · [擴充套件儲存][ext-storage] · [Native Messaging][native] · [MV3 WebSocket][ws] | 搬 cookies／登入狀態到別的 context 會擴大憑證暴露面，而且 DBSC 續期未知。**封存搬移路線**。若 B 的除錯權限或連線體驗不合格，可以讓 A 在原分頁執行窄操作。 |
| **C · rookie／rookiepy、browser_cookie3** | `rookie` Rust crate 和其 Python binding `rookiepy` 的可核對發布版本均為 0.5.6。上游 2026-06-07 封存。獨立的 Python 套件 `browser-cookie3` PyPI 最新為 0.20.1，來源包發布於 2024-12-20。上游 README 列出 Windows、macOS、Linux 的 Chrome，同時註明測試版本有限。舊版或不同環境的讀檔成果不能推論成支援目前 Windows ABE、所有 Chrome profile，或都需管理員權限。Cookie 是否失效由瀏覽器與站方共同決定。 [rookie repo][rookie] · [Rust crate][rookie-rs] · [rookiepy PyPI][rookie-py] · [browser-cookie3 PyPI][bc3] · [browser_cookie3 README][bc3-source] | **淘汰**。它們的產品依賴是 browser 儲存與 OS 解密，與操作現有 Chrome 分頁的目標無關。此研究只核對公開資料。 |
| **D · 自維 Chromium／Electron** | 自己的 Chromium runtime 可以開自己的瀏覽器資料目錄。沿用 Chromium 程式碼，無法推定可以匯入他方 profile 的應用程式或裝置綁定狀態。ego(lite) 底層細節無可獨立核對的一手實作。 [Chromium user data directory][profile] · [Google Windows ABE][abe] · [Chrome DBSC][dbsc] | **淘汰**。需維護瀏覽器更新與安全修補，自用一台家用電腦沒有這個需求。 |

## 4. 研究交付與證據

- [B · 本機 Chrome 與手機遠端派工](F-13-design-B-local-chrome.md) 包含使用權限、核准、風控及失敗恢復。
- [A · Companion Extension 草案](F-13-design-A-companion.md) 評估原提案的登入狀態搬移，並定義原分頁受控操作版。
- [PoC 結果與相容性](F-13-poc-results.md) 記錄 macOS 上 Playwright 1.65.1 的測試。B 在 Chrome 157 與 Chrome for Testing 159 的既有 context 讀到保護頁，新 context 收到 401。Chrome for Testing stable 158 可回應基本 CDP 探測，Playwright attach 則逾時。A 成功同步一筆非敏感偏好。憑證搬移與 Google DBSC 帳號的 A/B 比較未驗證。

## 5. 決策

**做 B 的個人唯讀 MVP，先通過家機當期 Chrome 的相容性驗收。** 先選 YUI 擁有且條款允許的低敏感站點。家中本機 bridge 以出站 TLS 拉取同一個人的限時工作，Chrome 與瀏覽器授權留在家中。nekonode 沿用手機端既有登入、裝置發放與撤銷流程和工作狀態呈現，新增個人裝置的工作授權與隔離。現有 Mail 收信、`verified_sender` 或群組成員身分只證明對應的傳輸身分，不能直接授權瀏覽器操作。 [現有裝置及 Mail 契約](../05-sds.md)

| 階段 | 驗收產出 | 估計一位工程師 |
| --- | --- | --- |
| B 本地 | Chrome 專用資料目錄、本機啟停、工作 origin 限制、登入暫停與固定唯讀能力。在測試站確認準備與重連 | 2–3 人日 |
| 手機 → 家中 | 個人裝置配對、工作驗證、短效授權、離線／到期、收據、撤銷，完成一個低風險唯讀任務 | 3–4 人日 |
| 實機驗收 | 家機睡眠、重啟、斷網、Chrome 更新、重送、拒絕跨 origin、唯讀結果隱私與一個核准的外部測試站 | 2–3 人日 |
| 遠端確認寫入（選配） | 取一個可安全核對的寫入類型，實作既有 WebApp 的手機確認與防重複行為，完成拒絕／過期／取消測試 | 另 4–6 人日 |
| A 原分頁版（備用） | 單站 allowlist、Native Messaging、瀏覽器端權限／撤銷與易用性原型 | 另 4–7 人日 |

首階段共 **7–10 人日**，含上表前三列。估算假設家機已能維持所需的使用者桌面和網路、既有裝置取消授權可沿用，且只做一個站點。跨平台、常駐分發、獨立可信手機簽署及新站點各自另估。開始動工前由 YUI 選定第一個低敏感站點。若 Chrome 的 attach 無人值守實測不可靠，先保留在家互動式操作，再評估 A 原分頁版。

## 6. 安全、帳號風控與條款

- **本機邊界。** 目標網站的 cookies、Web Storage 裡的憑證、密碼、驗證碼、瀏覽器資料和除錯端點留在家機。Git、Mail、VPS、模型提示、測試輸出與 log 均排除上述資料。初版手機結果只含預先定義的低敏狀態。DOM、頁面來源、截圖、下載物可能含私密資料，同樣維持本機。ABE 繞過、系統存放區解密與瀏覽器金鑰提取均不在研究範圍。
- **每站同意。** YUI 在家機先看並核准完整 origin、瀏覽器 profile、站點操作及到期時間。預設排除主要信箱、金融、政府、管理權限與帳號安全頁。任何新 origin、外部子頁、送出或更改動作都要重新判定許可。站方可能因新 profile、異常活動或自動化要求重驗、限流或停權。遇挑戰即暫停，重複嘗試會增加風險。
- **Google／Gmail／Cloud。** Google 條款限制繞過保護，以及違反機器可讀指示的自動化取用。正式啟用前逐站核對 Google 服務專屬條款、組織政策和核准的操作。Gmail 等有官方 API 時優先評估最小 scope，第三方工具受對應資料政策及可能的 OAuth 驗證要求。 [Google ToS][google-tos] · [Google API 使用者資料政策][google-api] · [Gmail scopes][gmail-scopes]
- **Discord。** 官方禁止在 OAuth2／bot API 之外自動化一般使用者帳號，違反可能被終止。排除 Discord 個人帳號的 agent 操作，維持經授權的 bot／OAuth 入口。 [Discord Self-Bot 政策][discord]
- **GitHub／Notion。** GitHub 有 ToS 與 AUP，檢查站點行為、規模、組織與存取政策。固定 API 任務可優先用受限 GitHub App 權限。Notion 評估官方 integration 並授權到具體頁面。API 及站方同意是按用途核對的項目。 [GitHub AUP][github-aup] · [GitHub App 權限][github-app] · [Notion integration][notion]
- **若日後外發。** 重新核對 Chrome Web Store 的最小權限、單一用途、揭露及資料處理要求，也逐站評估組織、平台與地區規則。此階段只研究 YUI 自用。 [Chrome Web Store 政策][cws]

[abe]: https://security.googleblog.com/2024/07/improving-security-of-chrome-cookies-on.html
[abe-source]: https://chromium.googlesource.com/chromium/src/+/30596b17824f2df08f219ded7a5313489e89d609/chrome/browser/os_crypt/app_bound_encryption_win.cc
[bc3]: https://pypi.org/project/browser-cookie3/
[bc3-source]: https://github.com/borisbabic/browser_cookie3/blob/master/README.md
[cdp-136]: https://developer.chrome.com/blog/remote-debugging-port
[cdp-144]: https://developer.chrome.com/docs/devtools/agents/get-started/configuration/
[cdp-issue]: https://github.com/microsoft/playwright/issues/40027
[chrome-faq]: https://chromium.googlesource.com/chromium/src.git/+/refs/heads/lkgr/docs/security/faq.md
[chrome-policy]: https://support.google.com/chrome/a/answer/2657289
[cookies]: https://developer.chrome.com/docs/extensions/reference/api/cookies
[cws]: https://developer.chrome.com/docs/webstore/program-policies/policies
[dbsc]: https://developer.chrome.com/docs/web-platform/device-bound-session-credentials
[dbsc-blog]: https://blog.google/security/protecting-cookies-with-device-bound-session-credentials/
[dbsc-google-mac]: https://chromium.googlesource.com/chromium/src/net/+/80d0122bdeacb0aa63fde0ba4ad9c559421b2f7e
[dbsc-mac]: https://chromium.googlesource.com/codesearch/chromium/src/+/d85ebf44b5e14f14e65de57d0019fb04099c66af
[dbsc-win]: https://developer.chrome.com/blog/dbsc-windows-announcement
[dbsc-ws]: https://workspaceupdates.googleblog.com/2026/05/prevent-account-takeovers-with-DBSC-now-generally-available-in-the-Chrome-browser-for-Windows.html
[discord]: https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots
[ext-storage]: https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies
[github-aup]: https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies
[github-app]: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app
[gmail-scopes]: https://developers.google.com/workspace/gmail/api/auth/scopes
[google-api]: https://developers.google.com/terms/api-services-user-data-policy
[google-tos]: https://policies.google.com/terms
[native]: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
[notion]: https://www.notion.com/help/create-integrations-with-the-notion-api
[profile]: https://chromium.googlesource.com/chromium/src/+/main/docs/user_data_dir.md
[pw-auth]: https://playwright.dev/docs/auth
[pw-cdp]: https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp
[pw-context]: https://playwright.dev/docs/api/class-browsercontext#browser-context-storage-state
[rookie]: https://github.com/thewh1teagle/rookie
[rookie-py]: https://pypi.org/project/rookiepy/
[rookie-rs]: https://docs.rs/crate/rookie/latest
[storage]: https://html.spec.whatwg.org/multipage/webstorage.html
[ws]: https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets
