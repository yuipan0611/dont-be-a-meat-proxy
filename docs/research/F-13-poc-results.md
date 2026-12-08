# F-13 PoC｜本機結果與相容性紀錄

2026-11-20 · macOS 27.2.1 arm64 · Node.js 24.18.0 · Playwright 1.65.1

兩個 PoC 使用獨立暫存目錄及 loopback 測試站。B 的合成帳號由測試站當場建立。A 只傳一筆由測試程式設定的介面偏好。記錄保留版本、HTTP 狀態及斷言結果。

| 案例 | 瀏覽器及步驟 | 結果 |
| --- | --- | --- |
| B · 按下登入按鈕，再首次 attach | 安裝的 Google Chrome **157.0.8103.80** 及 Playwright 附帶的 Google Chrome for Testing **159.0.8154.6**。以獨立 user data dir、`--remote-debugging-port=0` 啟動，透過系統可及性按下 fixture 登入按鈕並核對視窗標題已改為保護頁。Playwright 在此之後才首次連接。 | **兩版本通過**。原分頁重整 200，可看到固定保護頁標題。同瀏覽器新 context 收到 401。 |
| B · 自動化重跑 | 兩個 build 都另用獨立 CDP 連線準備測試帳號狀態，斷開後再 `connectOverCDP` 到原 context。 | **兩版本通過**。原分頁 200、新 context 401。B 測試未呼叫 cookie 讀取或匯出。 |
| B · Chrome for Testing stable | **158.0.8127.36**，官方 macOS arm64 測試版，使用同一個 fixture，分別以有視窗及 headless 啟動。 | **未通過**。本機 TCP、`/json/version`、直接 WebSocket 的 `Browser.getVersion` 均有回應，但 Playwright 1.65.1 透過 HTTP discovery 及直接 WebSocket（`noDefaults`）均逾時，未進到登入步驟。測試視窗也沒有成功顯示 fixture 標題。原因未確定，這筆結果限此測試版及環境。 |
| B · Chrome 144+ 從 `chrome://inspect` 發起 | Playwright #40027 的修正及現行 API 文件支援瀏覽器內啟用路徑。遠端場景仍須驗證 Chrome 的核准提示何時需要本機互動。 | **文件核對**。本機驗證使用啟動旗標。 |
| A · Companion 的本機傳輸 | 以 Playwright 附帶的 Chromium **159.0.8154.6** 載入 MV3，測試程式呼叫與工具列按鈕共用的擴充套件 handler。它只讀 fixture 頁面的固定主題偏好，loopback WebSocket 回傳固定資料，接收端以記憶體中的 `storageState` 建立另一個 Playwright context。 | **通過**。未匯入的 context 無設定，匯入後主題為 dark，cookies 為 0。不同路徑與普通頁面 WebSocket 連線均被拒絕。 |
| A · Native Messaging 原生主機 | 核對 manifest、host 註冊及特定 extension ID 等要求。 | **文件核對**。PoC 使用 WebSocket 路徑。 |
| A/B · Google、DBSC 開啟 | 需要專用 Google 測試帳號，並觀察該 session 的註冊與後續續期。家中 Chrome 和隔離 context 屬不同驗證條件。 | **未執行**。沒有已確認為 DBSC active 的專用 Google 測試帳號，A 的 PoC 使用非憑證資料。沒有 A 或 B 是否會被 Google 踢回登入的觀察值。 |

表內 build 為本機直接量測。研究當天 Chrome for Testing stable 提供 158.0.8127.36，普通 Chrome macOS arm64 的 stable 發布紀錄另含 158.0.8127.37，本機安裝版仍是 157。CfT 158.0.8127.37 的本機套件檢查未通過，普通 Chrome 158.0.8127.37 尚未實跑。A 使用 Playwright 自帶 Chromium，依其文件使用持久 context 載入開發版擴充套件。結果未涵蓋 Chrome Web Store 分發、原生 host 安裝及 Windows。 [Chrome for Testing 發布](https://googlechromelabs.github.io/chrome-for-testing/) · [Chrome 158 macOS arm64 發布紀錄](https://versionhistory.googleapis.com/v1/chrome/platforms/mac_arm64/channels/stable/versions/158.0.8127.37/releases) · [Playwright 擴充套件測試](https://playwright.dev/docs/chrome-extensions) · [Playwright #40027](https://github.com/microsoft/playwright/issues/40027)

## 重跑

研究附件在 [spikes/f13-browser-session](../../spikes/f13-browser-session/)。在工作區的附件目錄執行下列命令。將環境變數範例路徑換成本機已安裝的 Google Chrome 可執行檔。

```sh
npm ci --ignore-scripts
npx playwright install chromium
F13_CHROME_BIN='<Google Chrome 可執行檔路徑>' npm run poc:b
npm run poc:a
```

B 開啟新 Chrome 視窗。在 fixture 頁點 **Sign in as fixture user**，再回終端機按 Enter。無人工操作的本機重跑可將 B 改為 `npm run poc:b -- --fixture-auto`，它會以獨立準備連線按同一個按鈕，再斷線重接。兩種流程都會用新 context 當反例。A 用固定的 loopback fixture port 49871，需該埠空閒。兩支腳本正常結束時清掉暫存 profile。驗收檔只有狀態及版本。除錯追蹤與環境變數的協定記錄應保持關閉。

## DBSC 待驗證與產品門檻

B 有本機同 context 證據。對 Google 的判斷仍屬推論。若 YUI 決定 Google 是首要用途，B 的後續受控驗收要在一個獨立 Chrome 工作瀏覽器走正常登入，由 YUI 親手登入專用測試帳號，在本機查證確有站點 DBSC 活動。在所核准頁面比較初次 attach 與更新週期後的唯讀結果，僅留布林狀態及版本。遇 Google 安全警示或重登即停止。已看到初始頁面並不能判定 DBSC 續期正常。 [Chrome DBSC](https://developer.chrome.com/docs/web-platform/device-bound-session-credentials) · [macOS Google rollout 原始碼變更](https://chromium.googlesource.com/chromium/src/net/+/80d0122bdeacb0aa63fde0ba4ad9c559421b2f7e)

A 的產品備案是由擴充套件操作原分頁。若要比較 B 與此 A 版，可在同一專用測試帳號考察兩者在原分頁斷線、重連、更新週期後的行為。原提案的跨 context 憑證移轉比較仍空缺。手機到 VPS 再到家機、鎖屏、睡眠、重啟及站方條款許可也不在本機結果內。
