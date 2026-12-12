# 交接契約的隔離試驗（繁中）

## 範圍與可核對基準

- 本機分支 `experiment/typed-handoff`，獨立 clone `dbmp-contract-experiment`，起點主分支 `e344362df4045be1855c01cbb6379d306286bab9`。
- 手機 checkout `../dbmp-mobile`，分支 `codex/mobile-pwa`，HEAD `571d4b8aa20b5d43a3f3ead41602d631f6fbd8c6`。只讀，未搬入手機程式、改分支、推送、合併或部署。
- 主分支已有 Node client/hook、Node web、Go validator 與 Python ops；本案沒有把整個系統換語言。
- 指定兩個技能未出現在完整可用 cloud／environment 技能清單，採指定替代流程：先從 caller 重現錯誤，保留舊行為，排除本機依賴阻礙。

可核對手機相依範圍：`git diff e344362 571d4b8 --stat` 為 19 檔、717 增／10 刪。`web/src/mobile.mjs` 引入 `client/mail-client.mjs` 的 validateItem；`mobile-runtime.mjs` 使用 createMailClient.sendItem。手機自己維持 queued → mail_saved → agent_reported_in_progress/completed，並在 transaction 中重查 member 與 allowed_agents、保留 key／fingerprint、23 小時後 needs_review。後續報告依 Mail 作者及 thread 關聯，並非 online/已接手證明。這些檔案此次完全未改。未宣稱本實驗已整合或通過手機分支測試；合併前仍須在另個隔離 checkout 重跑其 mobile.test.mjs。

## 一條能跑的路徑

`runHook('checkpoint') → 原 outbox → createMailClient.sendItem → MCP send_message → confirmMail(unknown) → 原 saved 回傳／MailError → 原 hook 輸出與重送`。

原本 callTool 只檢查回應有可解析 JSON；`{}`、字串 ID、ID 0、錯誤 thread、`{status:'queued',message_id:42}` 都能讓 sendItem 回傳 saved。hook 甚至可能把 outbox 刪掉。新增 5 個 sendItem caller 測試先全部失敗（Missing expected rejection），再實作修正。新增 hook 測試用真 mail-client 加 mock fetch，驗證 queued 假回執後仍保留 outbox、顯示保存結果未確認，接著用原 key／原 payload 重送才移除。

TypeScript 只管 `client/contracts/handoff.mts`：queued、mail_saved、unconfirmed 的 discriminated union。只有 mail_saved 有 messageId；函式只接受 queued 作為輸入，外部回執型別是 unknown，逐欄檢查後才收斂。type-test 的 @ts-expect-error 驗證錯誤狀態不會被靜態接受。沒有 agent_accepted 型別，Mail storage 也不會被當成 agent 接手。

執行期拒絕非物件、陣列、非正整數／unsafe ID、不同 thread、矛盾 status、非字串 timestamp、非 boolean replay。保留 legacy 缺少 timestamp/thread 的回執；timestamp 只檢查字串，沒有把既有 `t` fixture 擅改為 ISO 必填。容許新增的 server 欄位。錯誤回執代表結果未確認，不能推論未儲存，因此仍沿用 E-HUB/protocol、retryable=true、同一 idempotency key。

原 success API `status:'saved'` 與欄位形狀不變。401/403、429、503、連線失敗、逾時、secrets、CC、reply thread、work_context、手動 approval 控制等仍由原 JS 路徑處理。沒有搬移 token、授權、收件者判斷或投遞到 Python。

## 原本已有什麼保障

`client/mail-client.mjs` 的 validateItem、validateWorkContext、detectSecrets 是實際 JS 執行期驗證；callTool/transport 已區分 not_saved、unconfirmed。hook 已用 MailError 決定保留或隔離 outbox。Go validator 和 server membership 是另一層邊界。手機亦已做 UUID、文字、agent scope、訂閱與 dispatch 檢查。這些不是「沒有型別所以沒有驗證」。

基準 client/web package scripts 及 CI 沒有 tsc/checkJs；web 的 esbuild bundle JSX 並不提供 TypeScript 靜態檢查。此次只增加窄小 strict TS 模組，沒有替舊 JS 宣稱全域型別安全。生成的 `.mjs` 入版控，check:contracts 重編到暫存目錄比對，避免源碼／runtime 漂移。TypeScript 5.9.3 是鎖定的 devDependency，安裝後 runtime 仍只有 Node；release 的固定檔案清單補入 generated/handoff.mjs，並測試安裝包確實收錄。

## Python 邊界與遷移建議

小組願意維護雙 runtime，Python 適合先做「無憑證、只讀已去敏狀態」的報表、分析或批次匯出。`experiments/handoff/report.py` 用標準庫接收 JSON stdin，驗證後輸出狀態名稱；fixture 和 TS 的正向投影共用。負向 fixture 包含 Python bool 是 int 子類的陷阱，明確拒絕 true 作為 ID。這是離線窄小契約消費者，沒有 daemon、HTTP service、retry worker 或 production dependency。

推薦順序：

1. **可選完全不遷移**：保留現有 JS＋測試，只用 JS 補回執驗證。若團隊主要痛點是功能／授權需求而非重構錯誤，這個成本最低。也可以只保留本地試驗供教學。
2. 若能讀懂本例 union、unknown 與 narrowing，先採這個回執邊界；維持 JS caller，不做全專案 checkJs/TS 化。正式整合時再把 check:contracts 加入 CI，不能只靠編譯產物。
3. Python 報表若有真實需求，再定版 schema/version、資料來源與去敏責任，做兩端共同契約測試。先 CLI，再評估服務化；只有部署與運維需求足夠時才增加服務程序。
4. 值得擴大的信號：有至少第二個真實 consumer、跨狀態欄位錯誤重複出現、同學能獨立修改並修復型別測試，且維護時間下降。下一個候選是 read-only work report，不是重寫 auth/queue/Go validator。

停止擴大的信號：型別只是在重複驗證器、schema 同步負擔大於收益、服務需要共享寫入 outbox 或搬移憑證。雙 runtime 可接受不等於每個功能都值得切服務。

## 驗證與限制

在 repo 根目錄：

```sh
npm ci --prefix web --ignore-scripts
npm ci --prefix client --ignore-scripts
npm run check:contracts --prefix client
node --test client/test/*.test.mts web/test/*.test.ts
python3 -m unittest discover -s experiments/handoff -p 'test_*.py' -v
python3 ops/release/test/install_test.py -v
```

client 現在直接 import `contracts/handoff.mts`，不再提交 `generated/handoff.mjs`（2026-12 TypeScript 遷移；發佈時才編譯成 `client/contracts/handoff.mjs`）。改完直接跑 check。離線示範：

```sh
printf '%s\n' '{"state":"mail_saved","idempotencyKey":"demo","messageId":42,"replay":false}' | python3 experiments/handoff/report.py
```

基準 141 tests：128 pass、0 fail、13 skip；新增後 150 tests：137 pass、0 fail、13 skip。13 個 native Agent Mail 整合測試因未有 MAIL_BIN 跳過；有 mock MCP／hook 串接證據，不是 live Agent Mail／production 驗收。測試機 Node v24.22.3，沒有宣稱跑過 Node 22、Windows、Go 全套或手機實機。首次 web 基準因 clone 尚未安裝 acorn 失敗，npm ci 後基準全通過。

相容性風險：舊 server 若回字串 ID 或與請求不同 thread，現在會保留 pending 並顯示未確認；這是刻意防止錯誤成功，但正式採用前要以實際 Mail 版本確認。未新增自動重試策略、dedup window 或 agent ownership protocol。sendControl 回執未納入這條遷移，因此不能說所有 Mail 邊界已驗證。

補充驗證：安裝器 `install_test.py` 2 pass（Node 20 拒絕、release install/update/rollback），Python 報表 1 個 fixture-driven test pass，strict type check 與生成內容比對通過。安裝測試只使用暫存 HOME 與 loopback fixture，沒有執行 publish。
