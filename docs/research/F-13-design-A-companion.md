# F-13 A 草案｜Companion Extension

2026-11-20 · 保留原分頁受控操作方案 · 憑證搬移原案封存

## 原案可行性

Chrome 的 cookies API 有明確的擴充套件與主機權限條件。頁面 localStorage 按完整 origin 隔離，cookie 的適用網域、store、路徑和分區規則有各自的語意。Playwright `storageState` 可接收 cookies 及 origin 狀態，其範圍有明確定義，未涵蓋 DBSC 的註冊或不可匯出的金鑰。在同一台家機轉給另一個 Chrome 或 Playwright context，憑證會多一份，原狀態能否在過期後續期仍未知。Google 的 A/B 比較沒有實測結果。基於 YUI 要在原家機操作的目的，封存登入狀態複製及重放的 A 原案。 [Chrome cookies API](https://developer.chrome.com/docs/extensions/reference/api/cookies) · [Playwright 驗證狀態](https://playwright.dev/docs/auth) · [Chrome DBSC](https://developer.chrome.com/docs/web-platform/device-bound-session-credentials)

## 架構與資料流

家機接收端沿用 [B 的裝置與手機派工方案](F-13-design-B-local-chrome.md)。A 以 MV3 Companion Extension 作為站點執行器，操作已登入的原分頁。家機接收端和擴充套件各驗一次站點及工作類型。公開 Chrome 文件支持這兩端使用 Native Messaging。PoC 裡的 loopback WebSocket 只搬介面偏好，用來確認 MV3 到本機程序的資料路徑。

```mermaid
flowchart LR
    Phone["手機 nekonode"] --> Hub["個人工作佇列"]
    Bridge["家機 bridge"] -->|"出站 TLS"| Hub
    Host["Native Messaging host"] <-->|"本機使用者 IPC"| Bridge
    Extension["MV3 Companion Extension"] <-->|"核准的工作及低敏結果"| Host
    Extension -->|"核對 origin 並執行固定的站點動作"| Tab["原本已登入的 Chrome 分頁"]
```

1. YUI 安裝擴充套件與使用者層原生 host，在家機配對且明確核准一站。Chrome 在擴充套件建立 Native Messaging 連線時啟動 host。原生 host 透過受使用者權限保護的本機 IPC 與常駐 bridge 連接。Bridge 可在 Chrome 關閉時繼續回報瀏覽器未就緒。
2. Bridge 透過本機管道提供固定操作、origin、時限和參數格式。Extension 檢查正在使用的 profile 及綁定的頂層文件。路由改變、重新載入、分頁換頁、框架或跨 origin 都須重新比對，拒絕使用任意程式碼或 selectors 的遠端工作。
3. Extension 只傳回預先允許的結果欄位，例如工作成功及站點狀態。對來源頁面及網站文字採不可信輸入處理。登入由 Chrome 原生 session 處理。Cookie、token、表單秘密與完整頁面保留在瀏覽器。

## 權限與每站同意

- Manifest 採 `nativeMessaging`、必要的 `scripting` 與選用 host permissions。原生 host registration 只允許精確 extension ID，限定當前 OS 使用者，以窄 schema 處理訊息。Chrome 的 host manifest 與安裝路徑依 OS。使用者撤銷裝置、停用擴充套件或移除權限都使後續操作失敗。 [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
- 任務只在明確選定的 tab、頂層 document 和 origin 內執行。瀏覽器站點權限用與目標匹配的最窄 host pattern，擴充套件再核對 scheme、實際 host、port、操作、有效期限及同意狀態。以 `activeTab` 為單次互動選項，需要使用者明確手勢。離家後能執行的唯讀任務需預先核准可持續的站點權限。常駐版 manifest 無 `cookies`、全站權限或常駐全頁收集。 [Chrome 權限](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions) · [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)
- 家機授權卡顯示使用哪個瀏覽器、要去哪一站、將讀哪些欄位、會否送出、是否可從手機執行及到期時間。站點授權在家機授予與撤銷。使用者可關閉全功能、單一網域或某類操作。需要人工批准的寫入沿用 B 的一次性確認流程。
- WebSocket 如作為開發工具，僅限 loopback 及測試資料，驗證本機對端仍是獨立責任。A 的 PoC 用 Origin 拒絕普通網頁。Origin 可被直接連線的本機程序偽造，不能充當產品端的身分證明。正式方案預估 Native Messaging 的安裝與維護成本。 [MV3 WebSocket 生命週期](https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets)

## 整合及失敗行為

| 情況 | 行為 |
| --- | --- |
| Claude in Chrome 已在用 | 兩個擴充套件各自保有權限。Claude 可提議工作，Companion 仍需核對自己的授權。需要互動式處理時由使用者切回 Claude，bridge 暫停該分頁背景工作。 [Claude Code 與 Chrome](https://code.claude.com/docs/en/chrome) |
| Codex Computer Use 已在用 | 由原有桌面工具操作可見畫面，其作業系統權限照舊。需要接管時 bridge 釋放工作鎖，回報「人工處理中」，收據維持在同一個工作 ID。 [OpenAI Computer Use](https://developers.openai.com/codex/app/computer-use) |
| Chrome 關閉、service worker 休眠、native host 不可用 | 手機顯示未就緒或等待站點。重新連線後核對現有 tab、授權與本機收據，過期工作直接關閉。新安裝或 host 版本不匹配需家機操作。 |
| Session 過期或站方要求再驗證 | 保留原分頁，暫停並提示 YUI 親手處理。回到已核准頁面後，用有效授權與期限決定能否恢復。 |
| 站點權限撤銷、分頁切換、origin 改變 | 拒絕或暫停並通知手機。只有新的本機同意能擴大站點範圍。程式無法驗證寫入是否完成時需要人工核對。 |

暫不排 A 的開發。如果 B 在實機因無人 attach 的確認、debug 範圍或維護成本而不可用，再以一個唯讀站點和原有 tab 評估 A，確認單一站點的安裝、上線與撤銷是否優於 B。
