# F-13 B 草案｜手機派工，家中 Chrome 執行

2026-11-20 · 單一使用者 · macOS 優先 · 本機實驗已驗證 CDP attach

## 架構與資料流

```mermaid
flowchart LR
    Phone["手機 nekonode WebApp"] -->|"登入後提交工作、確認"| Hub["Hub 個人裝置工作佇列"]
    Home["家中本機 bridge"] -->|"家機先發起 TLS 連線"| Hub
    Hub -.->|"限時工作、取消與確認狀態"| Home
    Home -->|"受限本機呼叫"| Chrome["Chrome 專用 user data dir"]
    Chrome -->|"在原 context 讀取"| Site["YUI 核准的站點"]
    Home -->|"狀態碼與低敏結果"| Hub
    Hub -->|"進度與結果"| Phone
```

1. YUI 在家機啟動本機 bridge，新增專用 Chrome 工作瀏覽器，在站方 UI 親手登入。專用瀏覽器使用另一個 **user data dir**，每次重啟沿用。家機保有的既有登入狀態由這一刻建立。日常 Chrome 的 profile 不移轉。日後測試 Chrome 144+ 的互動式 attach 時，才評估能否直接採用已開的日常 Chrome。
2. YUI 在手機登入既有 WebApp，選配對裝置與已核准的工作。Hub 家機認證沿用既有個別裝置的核發、撤銷、TLS 驗證與狀態呈現。新增的個人佇列按 WebApp owner 和家機 ID 隔離，入列、讀取、確認、取消均在伺服器端重新檢查歸屬，網頁寫入端點防 CSRF。現有 Mail 可送「工作已入列」或「需要本人」之類狀態，Mail 原文及群組寄送身分不能驅動瀏覽器。 [現有裝置與訊息設計](../05-sds.md)
3. 家機在 YUI 的登入桌面以 macOS 使用者層常駐程序執行，向 Hub 開出站 HTTPS，維護心跳，接收限時工作。MVP 用短輪詢和有限退避，之後有延遲需求再改事件流。瀏覽器工作需要桌面登入和可用 Chrome，睡眠、登出、關機都要顯示離線或暫停。
4. Bridge 驗證工作版本、唯一 ID、目標裝置、預先核准的站點操作與截止時間，再取得瀏覽器的單工作鎖。執行器使用本機固定的讀取流程，工作訊息只帶已定義操作及受限參數，權限設在執行器。模型可提議操作，橋接層只接受已定義的能力。回手機的結果只含預先定義的低敏欄位和狀態。網站原文、截圖、cookie、URL 參數、驗證秘密與除錯端點不進佇列和記錄。

## 權限與使用者體驗

- **第一次在家配對。** 從 WebApp 選「家中 Chrome」，在家機確認手機或登入身分與裝置，顯示瀏覽器遠端控制開關與撤銷動作。Bridge 在本機維護 owner、配對裝置與政策，撤銷後拒絕待處理工作。Hub 家機裝置 token 是傳輸身分。開啟瀏覽器權限需家機本人同意。
- **每站同意。** 家機授權卡顯示完整 origin（協定、主機、port）、工作瀏覽器名稱、可做動作、操作結果會否傳回手機、有效時間。提供「這次允許」、「允許這類唯讀工作至指定時間」和「拒絕」。切到其他 origin、新分頁、子框架、重導向或擴大範圍時重新比對。確認身份供應商的登入流程由 YUI 操作，agent 不跨入登入頁。這是執行器的頁面操作邊界，網頁載入自身資源仍由瀏覽器及站點安全政策決定。
- **官方 Chrome attach 的權限。** 傳統除錯埠沒有 Chrome 本身的每網域權限。MVP 由 bridge 自行啟動並辨識專用 profile 的 Chrome，只採本機 loopback 短期端點，其他程序無法經 Hub 取到端點。以 OS 檢查確認埠的 bind 範圍，瀏覽器及 adapter 設定權限限於本機使用者。LAN 公開埠、反向代理、CDP tunnel、通用 CDP 命令及任意 JavaScript 執行均排除。Loopback 仍可能被同機程序存取。如果這項風險超出接受範圍，改評估由 bridge 管理的 pipe 或 A 的站點操作權限。 [Chrome 遠端除錯限制](https://developer.chrome.com/blog/remote-debugging-port) · [Playwright CDP API](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp)
- **離家時的核准。** MVP 允許短效唯讀工作，主網域及動作由 YUI 離家前核准。後續若新增寫入，手機需列出站點、動作、影響對象及精確內容，使用者確認後才可執行。把工作 ID、裝置、內容雜湊和期限綁定到一次性核准。首版信任 Hub 驗證 WebApp 身分，家機即使收到來自 Hub 的請求也只接受本機預先核准的有限工作。若寫入要抵抗 Hub 遭入侵，需獨立可信的手機元件負責呈現實際動作及簽署確認，家機以初次配對保存的公鑰驗簽並拒絕重送。由同一 VPS 供應的 WebApp 畫面無法獨立證明使用者看到的內容。手機離線、未確認、內容變動或到期均停止。帳號安全、金流、存取權變更及不可逆操作在首版停留於人工操作。

## 與現有工具銜接

- **B 的 Playwright adapter** 負責無人時的已定義工作。此 adapter 使用 `connectOverCDP` 取得專用 Chrome 現有 context，在約定分頁執行該工作。Bridge 管理瀏覽器、分頁和 adapter 的持有權與時限。工作結束時斷開 adapter，依本機設定決定是否關閉專用瀏覽器。
- **Claude in Chrome** 可透過官方擴充套件選擇 Chrome、管理站點授權及重新連線。公開文件提供工具自己的權限和互動路徑，現有 repo 未見可供 bridge 呼叫的共用 session API。首版讓 Claude 發出結構化工作提議，和手機一樣要通過 bridge。互動式查驗先由本機釋放分頁控制，限 YUI 已核准交付給該工具的頁面資料。 [Claude Code 與 Chrome](https://code.claude.com/docs/en/chrome)
- **Codex Computer Use** 能在本機使用作業系統提供的介面操作 Chrome。現有 GUI 派工可支援低敏感的互動式查驗，操作時先暫停同一 profile 的背景工作。B 的無人值守流程使用自己的本機執行器。進入登入或私密頁面時交還 YUI。導入外部工具前確認它會傳給模型的內容，允許之後才啟用畫面、DOM 等輸入。 [專案 GUI 派工](../../ops/agents/delegate-gui.sh) · [OpenAI Computer Use](https://developers.openai.com/codex/app/computer-use) · [OpenAI Browser](https://developers.openai.com/codex/app/browser)

## 斷線、重登與恢復

| 情況 | 本機與手機的行為 |
| --- | --- |
| 家機睡眠、登出或斷線 | 心跳逾時標成離線。工作保留到原截止時間。重連以最新授權狀態和本機工作收據核對，逾期丟棄。 |
| Chrome 關閉或更新 | 回報「瀏覽器未就緒」。若 YUI 預先同意，按原專用資料目錄重新啟動並重做自檢。DBSC 狀態、附著權限與 session 是否仍有效要重新觀察。日常 Chrome 的互動式模式保留 Chrome 允許連線的提示。 |
| Chrome 仍開著，CDP 斷線 | 讀取可在核准時限及次數內重試，但需重新核對 target、頁面 origin、帳號狀態與取消。正在進行的寫入若無法確定結果，標成「結果待核對」，避免重送。 |
| 重登、2FA、CAPTCHA、帳號警示 | 暫停工作，通知手機需要 YUI 完成人工驗證。登入或驗證完成後重新檢查網站狀態、任務有效性和授權，再由 YUI 恢復。 |
| 站點改版、額外重導向、來源不符 | 停在未執行狀態。提示站點流程已變更或需要新同意。停用舊版站點能力直到修正。 |
| 收件重送或多端同時送入 | 以工作 ID 和不可變參數判斷同一工作，原子領取，使用本機去重收據。同 ID 不同內容拒絕。每個 profile 同一時間只接受一件工作。 |

第一輪驗收需覆蓋取消、授權撤銷、手機及家機斷線、復網重送、Chrome 重啟、拒絕跨 origin、站點要求重登及既有身分誤用。若部署 B 後確認「必須在日常 Chrome 操作」且 attach 常需現場確認，改測 A 受控原分頁模式。
