# don't be a meat proxy — agent 協作規則

## 目標與範圍

讓 Orca 裡的 Claude、Codex、Antigravity 透過可追蹤的派工與回報協作，不必讓使用者轉貼訊息。先把協作通道初始化並驗證；應用程式的功能、介面、部署另依使用者任務決定。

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
| PM-Emily | Claude | `/Users/panh.c/orca/projects/don't be a meat proxy` |
| swe-Tom | Claude | `/Users/panh.c/orca/workspaces/don't be a meat proxy/swe-Tom` |
| swe-Ben | Claude | `/Users/panh.c/orca/workspaces/don't be a meat proxy/swe-Ben` |
| codex-senior-swe | Codex | `/Users/panh.c/orca/workspaces/don't be a meat proxy/codex-senior-swe` |
| agy-junior-swe-1 | Antigravity | `/Users/panh.c/orca/workspaces/don't be a meat proxy/agy-junior-swe-1` |
| agy-junior-swe-2 | Antigravity | `/Users/panh.c/orca/workspaces/don't be a meat proxy/agy-junior-swe-2` |

先保留各工具已設定的模型、effort 與權限。模型名稱以啟動回執／實際程序為準。

## 檔案與證據

專案主目錄是上表 PM 工作區；桌面的同名資料夾並非 Git repo。已有的各 worktree 是不同 Git 分支，主目錄新增文件不會自動出現在其他分支。此次已同步 AGENTS.md、CLAUDE.md；後續由 PM 納入版本管理後依任務整合，不要覆寫既有工作。

驗收至少包括：派工確實開始、worker 回報、PM 自動收到回報，以及一次後續訊息的往返。初始化報告存於主目錄 `docs/orca-initialization.md`，分開列成功、失敗、待核准，不得把離線工作區算成功。
