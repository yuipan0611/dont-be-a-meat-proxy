# don't be a meat proxy — agent 協作規則

## 目標與範圍

讓 Orca 裡的 Claude、Codex、Antigravity 透過可追蹤的派工與回報協作，不必讓使用者轉貼訊息。先把協作通道初始化並驗證；應用程式的功能、介面、部署另依使用者任務決定。

## 程式語言（所有 agent 必讀）

- 跟前端互動的程式一律用 TypeScript（YUI，2026-12-11）：瀏覽器 UI（React＋TypeScript）、UI 呼叫的 web 伺服器與 API、前後端共用的型別與 client，以及它們的測試。
- 其他元件（bot、背景工作、ops 腳本、資料處理、CLI 工具）可以用 TypeScript、Rust 或 Python，挑適合的。既有的 Python 與 Go 照舊。
- 不再新增手寫的 JavaScript。只有建置產出是 `.js`（例如 esbuild 打包給瀏覽器的檔案），而且不進 git。
- 要改舊的 `.js`／`.mjs` 檔時，先把那個檔案轉成 TypeScript 再改：一次轉一個檔案或一個模組，只加型別、不改行為，用測試確認前後一致。不做一次全部重寫。
- TypeScript 怎麼跑：伺服器、bot、腳本和測試由 Node 直接執行 `.ts`（Node 22.18 以上內建的 type stripping，不用先編譯）。所以只能用可以直接抹掉的型別語法：不用 `enum`、`namespace`、建構子參數屬性，`import` 要寫完整副檔名（`./x.ts`）。瀏覽器程式由 esbuild 打包。各套件的 `npm test` 會跑 `tsc` 檢查型別。
- nekonode client（會在組員電腦上跑，支援 Node 22.0 以上）的原始碼也寫 TypeScript（`.mts`）。組員電腦跑不了 `.ts`，所以 `ops/release/build.mts` 發佈時把 `.mts` 抹掉型別、編譯成同路徑的 `.mjs` 放進壓縮檔，manifest 記的是編譯後的雜湊；編譯結果不進 git。還沒轉的 client 檔案和 `install/` 照舊列在舊檔清單裡，之後一批一批轉。
- CI 會擋新增的 JS 檔：`ops/ci/no-new-js.ts` 對照 `ops/ci/legacy-js.txt`（現有舊檔清單，只減不增）。舊檔轉成 TypeScript 後，把那一行從清單刪掉；清單列了已不存在的檔案，CI 也會失敗。

## 協作通道

- 使用 Orca 原生 `orchestration`，先讀 `orca skills get orchestration --json` 與 `orca skills get orca-cli --json`。依版本對應的指南行事。
- 不把 Claude 的跨 session 傳訊當成本專案的協作主通道：它不能涵蓋 Codex、Antigravity，且可能有跨權限模式核准閘門。
- 不為解決傳訊而修改任何 agent 的權限模式、全域設定或關閉審批。
- PM-Emily 是協調者。先確認 `orca orchestration run-current --json`；沒有 Run 才建立，目標改變才另建。保留既有 Run 記錄。
- 用 `orca worktree ps --json` 與 `orca terminal list --json` 確認實際在線狀態；側欄有名字不代表 agent 正在執行。handle 會隨 runtime 改變，不能寫死。
- 要結果回來時，用 `orca orchestration worker-start --spec ... --worktree <明確的既有工作區 selector> --agent <原有 agent>`。使用者會繼續操作的 worker 加 `--keep-open`。
- 要繼續使用已啟動的 worker，使用其 dispatch id 發 `orca orchestration send --to dispatch:<id> --subject ... --body ...`，不要重複啟動。
- 不把 `accepted`、`input_accepted`、發信成功或終端 idle 當作收件者已完成任務。完成需要對應 Task／Dispatch 的 `worker_done --outcome succeeded|failed` 與具體證據。
- 工作者只執行自己收到的 Task，依派工 preamble 使用 `ask`、`worker_done`。協調者啟動獨立工作後結束回合，讓 Orca 的通知喚醒，不用 polling、sleep loop 或腳本消耗 inbox。
- `check` 只處理自己的信箱；不得代替其他 agent 消耗訊息。讀取診斷用 inbox、worker-show、worker-read。
- timeout／無輸出不代表已退出，不得因此重發或重啟。失敗先讀 orchestration recovery guide，確認原請求與現有資源。
- agent 無法啟動或 provider 不可用，回報原錯誤；不私下改用另一個 provider 或宣稱測試通過。
- 只有本專案是此次初始化範圍。不要操作同名 PM 的其他專案。

## 既有團隊

| 角色 | Agent | 既有工作區 |
| --- | --- | --- |
| PM-Emily | Claude | `~/orca/projects/don't be a meat proxy` |
| swe-Tom | Claude | `~/orca/workspaces/don't be a meat proxy/swe-Tom` |
| swe-Ben | Claude | `~/orca/workspaces/don't be a meat proxy/swe-Ben` |
| codex-senior-swe | Codex | `~/orca/workspaces/don't be a meat proxy/codex-senior-swe` |
| agy-junior-swe-1 | Antigravity | `~/orca/workspaces/don't be a meat proxy/agy-junior-swe-1` |
| agy-junior-swe-2 | Antigravity | `~/orca/workspaces/don't be a meat proxy/agy-junior-swe-2` |

先保留各工具已設定的模型、effort 與權限。模型名稱以啟動回執／實際程序為準。

## 檔案與證據

專案主目錄是上表 PM 工作區；桌面的同名資料夾並非 Git repo。已有的各 worktree 是不同 Git 分支，主目錄新增文件不會自動出現在其他分支。此次已同步 AGENTS.md、CLAUDE.md；後續由 PM 納入版本管理後依任務整合，不要覆寫既有工作。

驗收至少包括：派工確實開始、worker 回報、PM 自動收到回報，以及一次後續訊息的往返。初始化報告存於主目錄 `docs/orca-initialization.md`，分開列成功、失敗、待核准，不得把離線工作區算成功。

## GitHub 公開版（作品集）— 所有 agent 必讀

- **本機這個 repo 是私人工作 repo，永遠不加 GitHub remote、不直接 push。** 它含 VPS IP、Discord ID、個人路徑、原始驗收證據等，不能公開。
- 公開版在 https://github.com/yuipan0611/dont-be-a-meat-proxy（PUBLIC，2026-11-18 上架）。它是由本 repo **去識別化**後產生的另一份歷史：敏感值換成 placeholder（如 `<VPS_IP>`、`<GUILD_ID>`），作者統一為 `yuipan0611 <239425700+yuipan0611@users.noreply.github.com>`，移除原文證據與 `spikes/`。
- **要更新公開版，只能走去識別化發佈腳本**（P-9 建立後見 `ops/publish/README.md`）：掃描 → 去識別化 → gitleaks＋敏感 grep 必須 0 命中 → 乾淨 clone 跑離線 CI → PM 確認後才推。任何一步失敗就停，不准手動繞過。
- 推送 GitHub 屬對外發佈：必須由 PM 經 YUI 在對話中明確同意後執行；worker 只準備，不推。
- 新增內容時，不要把秘密、真實 ID、IP、email、本機絕對路徑寫進程式或文件；需要時用 placeholder 或設定檔（不進 git）。去識別化規則表放在 `ops/publish/`，新增敏感類型要同步更新規則。
- 第一次上架的稽核紀錄：codex-P8 worktree 的 `publish-review/publish-audit.md`（gitleaks 108→0、217 commits）。

## 需要電腦操作（GUI）時改派 Codex

- Orca 裡的 Claude Code 是終端機版，**沒有 Computer use**（點畫面、桌面 App、RustDesk、需登入的網頁）。Codex 有。
- 需要 GUI 時，Claude 不要硬做或叫使用者自己點，改用：`sh ops/agents/delegate-gui.sh "<具體步驟與完成條件>"`。它會在固定工作區 `codex-gui` 啟動 Codex（`--keep-open`），附上標準安全規則，完成後以 `worker_done` 回報。
- 能用 CLI／API 完成的（gh、curl、ssh、orca）就不要派 GUI。
- 安全規則不變：登入、密碼、token、client secret、驗證碼、CAPTCHA、UAC 一律由 YUI 親手處理；Codex 不讀、不複製、不輸入任何秘密。
- 專案 `.claude/settings.json` 有一個 `UserPromptSubmit` hook（`ops/agents/gui-intent-hook.mjs`），偵測到 GUI 類請求時自動提醒以上流程；它只注入提醒，不阻擋、不執行動作。
