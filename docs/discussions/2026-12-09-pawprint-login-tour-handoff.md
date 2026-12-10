# Pawprint 登入頁與自動操作導覽

Claude 負責做登入頁與操作導覽。Codex 負責驗收和接到正式 Hub。請從已發布的 `claude/light-web-redesign`（基準 `83e6879`）往下做，保留該分支的白板工作。

## 要做的畫面

- 以 Mausbot 首頁的動態情境、Notion 首頁的清楚視覺層級為參考。使用 Pawprint 自己的暖白、陶土色、黑貓和便貼。這是原創 Pawprint 介面，請勿仿製參考網站的版面或素材。登入按鈕要比動態導覽更容易找到。
- 動態畫面必須自然示範真實流程。任何已登入者都能建立小組，成立後由該組管理員產生有黑貓的 QR Code，隊友掃碼並登入後還要按「確認加入小組」，加入後可在小組頁替 Agent 命名，再開啟共用白板。用範例小組與虛構 Agent，畫面上標示操作示範。示範 QR 不含有效邀請或可用憑證。
- 自動播放逐步切換。提供暫停、繼續和直接選步驟。系統偏好減少動態時預設靜止，仍能逐步閱讀。暫停時畫面不換步也停止裝飾動態。鍵盤可用，標籤清楚。不播放音訊。主要動作用 opacity/transform。手機寬 320–430 px 仍可登入或操作導覽，不可橫向溢出。

## 要接的兩個正式入口

- `GET /teams` 未登入顯示 Pawprint 自助小組。保留伺服器產生的登入按鈕（依已設定 provider）。取消登入回原頁時保留提示。入口的「已有 Hub 工作台帳號」連到 `/login`。登入後的小組清單、邀請頁 `/j/:code` 與任何 OAuth 路由都不在改版範圍。
- `GET /login` 是舊的邀請制 Hub 工作台。使用同個視覺模組時文案講工作台，不要把團隊 OAuth 按鈕替換進這裡。保留原先的 OAuth href（含 returnTo）、邀請網址輸入、取消登入提示和隱私權連結。兩頁都有可被讀取的主要標題與真人能按的登入入口。
- 交付可移植的 `web/src/onboarding-login.mjs`，匯出 `renderOnboardingLogin({ mode, controls })`，回傳本頁主要區域的 HTML。mode 為 `team` 或 `hub`。controls 是 Codex 在正式端傳入的可信 HTML，包括 OAuth、取消狀態、原有邀請表單與必要連結。請把 controls 放在登入區，不解析、更改或模擬其操作。用 `web/public/pawprint-onboarding.css`、`web/public/pawprint-onboarding.js`，圖樣放 `web/public/brand/`。需要新增其他檔案可交代用途。沒有 JS 時，登入 controls 依然可用。適用既有嚴格 CSP，靜態同源資產、不使用 inline script 或 style，不新增登入邏輯、方案或 OAuth 域名。
- 可以附一個僅用合成帳號的本機預覽。兩個參考網站與品牌圖僅供本次設計，工作限定在派工工作樹。可建立本機 commit，請勿推送、改正式服務、存取正式資料或憑證。

## 交付與驗收

交付 commit SHA、預覽啟動方式、模組接法、桌面與手機實際截圖。報告寫到 `docs/discussions/2026-12-09-pawprint-login-tour-report.md`。驗收會實際操作兩個登入頁、各步驟的自動播放與停止、鍵盤、窄螢幕、減少動態和 OAuth 導向。參考頁為 [Mausbot](https://mausbot.com/) 和 [Notion](https://www.notion.com/)。
