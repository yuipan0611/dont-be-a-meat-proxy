# Orca 初始化驗收

日期：2026-11-16（Asia/Taipei）

## 初始診斷

- Orca 1.4.259，runtime ready。
- 只有 PM-Emily 是 live terminal，其餘五個工作區沒有 live PTY。
- 尚未建立專案 Run，worker-list 是空的。
- 舊 Claude 跨 session 訊息曾因權限模式不同而被 held／expired；後來 Tom、Ben 的招呼才獲准送達。
- 採 Orca 原生 orchestration 作為跨 provider 協作通道，保留各 agent 既有權限設定。
- 已同步各工作區的 AGENTS.md、CLAUDE.md。

## 即時驗收

驗收已完成：五位 worker 全部通過，下列訊息由 PM-Emily 自動收取並記錄。

### Run

- `orca orchestration run-current` 初始為 `runId: null`（只有 `run_legacy_local` legacy 記錄，未動）。
- 建立 Run：`run_2f03d403a339`（objective：Orca 初始化通訊驗收）。
- Worktree selector 由 `orca worktree ps --json` 的 `address.worktree` 取得（identity:wt2:local:…）。
- Runtime 對應存於 `.local/team-runtime.json`；**Orca 重啟後 handle 會變，需重新 discover。**

### 派工（worker-start --spec-file … --worktree <identity> --agent <原 agent> --keep-open，未指定 model/effort）

| 角色 | 實際 launch agent | Task ID | Dispatch ID | worker-start 結果 |
| --- | --- | --- | --- | --- |
| swe-Tom | claude | task_e58a7ed4c33d | ctx_fec9a68c9e00 | ready（exit 0） |
| swe-Ben | claude | task_25377c7ea6ec | ctx_ede5948b1524 | ready（exit 0） |
| codex-senior-swe | codex | task_fe04eedb80e4 | ctx_ad61ecbcb9ec | ready（exit 0） |
| agy-junior-swe-1 | antigravity | task_5dc8c4a48ebc | ctx_abee5f8e5ff1 | ready（exit 0） |
| agy-junior-swe-2 | antigravity | task_35a75e75d8af | ctx_2f4762bcff26 | ready（exit 0） |

`ready` 只代表派工開始，不算通過；通過需 worker_done --outcome succeeded。

### 訊息證據（依收到順序）

| 角色 | question（worker→PM） | question 內容 | reply（PM→worker） | reply 內容 | worker_done |
| --- | --- | --- | --- | --- | --- |
| swe-Tom | msg_e31d2ebb882e | 我是 swe-Tom，pwd=…/swe-Tom。請回覆 ACK-20261116-swe-Tom | msg_8e27deaebd33 | ACK-20261116-swe-Tom | msg_3a1091712b0d succeeded |
| swe-Ben | msg_29ac5930ef05 | 我是 swe-Ben，pwd=…/swe-Ben。請回覆 ACK-20261116-swe-Ben | msg_bc727312e8d8 | ACK-20261116-swe-Ben | msg_e39e49b63c3f succeeded |
| codex-senior-swe | msg_d84948649a54 | 我是 codex-senior-swe，pwd=…/codex-senior-swe。請回覆 ACK-20261116-codex-senior-swe | msg_c546982ce94b | ACK-20261116-codex-senior-swe | msg_438c0759eb00 succeeded |
| agy-junior-swe-1 | msg_b766ac92b982 | 我是 agy-junior-swe-1，pwd=…/agy-junior-swe-1。請回覆 ACK-20261116-agy-junior-swe-1 | msg_76a363dae86a | ACK-20261116-agy-junior-swe-1 | msg_6e14db8fc1e4 succeeded |
| agy-junior-swe-2 | msg_9e827c7a67b3 | 我是 agy-junior-swe-2，pwd=…/agy-junior-swe-2。請回覆 ACK-20261116-agy-junior-swe-2 | msg_a5d40de95265 | ACK-20261116-agy-junior-swe-2 | msg_98b0c8a6e5b5 succeeded |

（pwd 前綴 `…` = `/Users/panh.c/orca/workspaces/don't be a meat proxy`，question 原文含完整路徑。）

PM 操作紀錄：第一次 reply 因 shell 迴圈參數切分錯誤，送出 `--id "msg_… 角色"`，Orca 回 `Message not found`（request IDs e70a8b2f…、977c62d2…、4cbb91a8…、ddf67de5…），無任何訊息被送出；隨後以正確 id 逐一重送成功，上表為成功的 reply。

### worker_done 紀錄

- **codex-senior-swe** — msg_438c0759eb00，outcome=succeeded（task_fe04eedb80e4 / ctx_ad61ecbcb9ec）。內容：ROUNDTRIP-20261116-codex-senior-swe；pwd=/Users/panh.c/orca/workspaces/don't be a meat proxy/codex-senior-swe；收到 ACK-20261116-codex-senior-swe；未建立、修改或刪除檔案。
- **swe-Tom** — msg_3a1091712b0d，outcome=succeeded（task_e58a7ed4c33d / ctx_fec9a68c9e00）。內容：ROUNDTRIP-20261116-swe-Tom；pwd=/Users/panh.c/orca/workspaces/don't be a meat proxy/swe-Tom；收到 ACK-20261116-swe-Tom（msg_8e27deaebd33）；未建立或修改檔案。
- **swe-Ben** — msg_e39e49b63c3f，outcome=succeeded（task_25377c7ea6ec / ctx_ede5948b1524）。內容：ROUNDTRIP-20261116-swe-Ben；pwd=/Users/panh.c/orca/workspaces/don't be a meat proxy/swe-Ben；收到 ACK-20261116-swe-Ben（msg_bc727312e8d8）；未建立、修改或刪除檔案。
- **agy-junior-swe-2** — msg_98b0c8a6e5b5，outcome=succeeded（task_35a75e75d8af / ctx_2f4762bcff26）。內容：ROUNDTRIP-20261116-agy-junior-swe-2；pwd=/Users/panh.c/orca/workspaces/don't be a meat proxy/agy-junior-swe-2；收到 ACK-20261116-agy-junior-swe-2。
- **agy-junior-swe-1** — msg_6e14db8fc1e4，outcome=succeeded（task_5dc8c4a48ebc / ctx_abee5f8e5ff1）。內容：ROUNDTRIP-20261116-agy-junior-swe-1；pwd=/Users/panh.c/orca/workspaces/don't be a meat proxy/agy-junior-swe-1；收到 ACK-20261116-agy-junior-swe-1；無檔案變更。

## 最終結果（全部 settled）

`orca orchestration worker-list --run run_2f03d403a339`：5 個 Dispatch 皆 `state: succeeded`、`liveness: live`、`terminalState: retained`（keep-open，保留給使用者）。最後一次 `check` 信箱為空。

| 角色 | 實際 agent（worker-list） | 派工 | question | reply | worker_done | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| swe-Tom | claude/claude-opus-5-5 | ready | msg_e31d2ebb882e | msg_8e27deaebd33 | msg_3a1091712b0d succeeded | ✅ 通過 |
| swe-Ben | claude/claude-opus-5-5 | ready | msg_29ac5930ef05 | msg_bc727312e8d8 | msg_e39e49b63c3f succeeded | ✅ 通過 |
| codex-senior-swe | codex/gpt-6.1-sol | ready | msg_d84948649a54 | msg_c546982ce94b | msg_438c0759eb00 succeeded | ✅ 通過 |
| agy-junior-swe-1 | antigravity | ready | msg_b766ac92b982 | msg_76a363dae86a | msg_6e14db8fc1e4 succeeded | ✅ 通過 |
| agy-junior-swe-2 | antigravity | ready | msg_9e827c7a67b3 | msg_a5d40de95265 | msg_98b0c8a6e5b5 succeeded | ✅ 通過 |

- **成功**：5／5（上表）。
- **失敗**：0。
- **待核准／blocked（信任、核准、登入）**：0。
- 驗收項目：派工開始（ready）✔、worker 回報（worker_done）✔、PM 由 Orca 自動喚醒收到回報（未 polling）✔、後續訊息往返（ask→reply→worker 被喚醒→worker_done）✔。
- 檔案：五個 worktree 的 `git status --short` 只有此次初始化同步的未追蹤 `AGENTS.md`、`CLAUDE.md`，worker 沒有其他改動。
- 未修改權限模式、全域設定、帳號或模型；未指定 model/effort。此次不 commit、不 push。
- 後續派工：對已啟動的 worker 用 `orca orchestration send --to dispatch:<dispatchId> …`，不要重新 worker-start。Orca 重啟後 dispatch／terminal handle 可能失效，需重新 discover（見 `.local/team-runtime.json` 說明）。

## Codex 獨立核對

已另外讀取 worker-list 與只讀 inbox，核對五個預期角色全為 succeeded／live／retained、五則 question 與五則 worker_done 全部由 PM 處理（handled=true）；PM 亦回到 tui-idle。快照：`.local/verification-20261116.json`。協作規則的 AGENTS.md 與 CLAUDE.md 已核對六個工作區內容一致。
