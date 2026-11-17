# P-2｜驗收腳本離線驗證與交接

- 驗證 UTC：2026-11-17T23:18:45Z（台北 2026-11-18）
- 工作分支：`yuipan0611/codex-P2`
- 起始 commit：`e93e18e6c7829a9c3f1c4b7693a9c0a213dddb37`
- 狀態：**工具與清單完成；正式 VPS／Discord 驗收未執行**
- 最終 commit 由 worker_done 隨回報附上；本文件不把自己的 commit hash 寫進同一份 commit。

## 改動與影響

新增 TC-14、TC-16～21 共七個入口、純判定邏輯、資料收集器、固定繁中 fixture、明示缺 credential 的正式 task service harness、設定／人工觀察範本，以及七份 checklist。`docs/delivery-S1.md` 的現行後端已改為 Groq `openai/gpt-oss-120b`，舊 Anthropic／Gemini 記錄保留在歷史段落。安全設定只新增本工具的實際測試命令與證據指標。

資料流：部署後 YUI 於 Discord 操作 → 腳本以 read-only DB／audit、helper receipt、MCP、gateway status、bridge JSON 收集 ID／時間／hash → 經遮罩持久化 → 純函式判定 pass／fail／pending → `run-<UTC>.md` 收據。沒有改服務程式、DB schema、部署設定、權限模式或全域設定。風險主要在未來 operator 使用 `--live --quota … --allow-recreate` 時暫時重建共享 gateway；清單要求安靜時段、無 in-flight reservation，並保留／恢復 baseline 上限和 ledger。

## TDD 與測試輸出

先建立判定測試並用空實作執行：11 個測試，1 pass／10 fail（預期紅燈），失敗包含撤銷判定、quota 不可呼叫 LLM、DM 15 秒、原文 hash、跨部署混用、缺證據及遮罩。補實作後同一批全部通過，後續補 CLI、正式 task service negative、假 MCP HTTP、redirect、私密檔權限及收據測試。

```text
$ node --test ops/acceptance/test/*.test.mjs
tests 21
pass 21
fail 0
skipped 0
exit 0

$ npm test --prefix bot
tests 65
pass 65
fail 0
skipped 0
exit 0

$ node --test ops/memory-bridge/test/*.test.mjs client/test/mail-client.test.mjs
tests 61
pass 61
fail 0
skipped 0
exit 0

$ git diff --check
exit 0

$ python3 /Users/panh.c/.codex/skills/safely-modify-codebase/scripts/manage_config.py validate --repo . --strict
VALID (existing 3 known unknowns retained)
exit 0

$ <local checklist/README link existence check>
PASS new checklist/README local links
exit 0
```

既有 bot tests 初跑因本工作區未安裝 `pg`／`discord.js` 而出現 54 pass／2 loader fail；執行 lockfile 對應的 `npm ci --prefix bot --ignore-scripts --no-audit --no-fund` 後為上列 65/65。套件／lockfile 沒有修改。最小改前 baseline 是 Hindsight client 3/3 通過。

測試只用合成 credential、假資料、臨時目錄與本機 loopback HTTP；沒有執行任何 `--live` 命令、沒有連真 VPS／Discord／Groq／GitHub，沒有讀真 token、沒有 push、沒有使用 spikes。

## 未完成的正式驗收／限制

- 所有真環境 TC 仍 pending；本機通過不能勾選正式驗收。部署後按各 checklist 執行，收據會列 UTC、部署 commit、operator、命令、非秘密輸出、exit、判定與缺項。
- TC-19 正向（真 Issue URL＋唯一 Hub task）刻意始終 pending。負向會在部署 bot 內執行正式 service 的 null-token／零 network／零 Hub write tripwire，另核對部署 credential absent、created audit 與 Mail task 搜尋；真 Discord 的 E-GITHUB 由人工觀察佐證。
- `/task` 的確認提示是 ephemeral，另一使用者無法直接看到按鈕時，跨使用者真 Discord 互動保持 pending；不能拿 service harness 測試冒稱已送達真 Discord interaction。
- TC-21 gateway 只有每日請求數 gate，無法據此證明 0.50 USD/day 的金額上限；`groqCostGate` 需 PM 的實際費用證據，沒有就 pending。沒有更改計費設定。
- TC-17 兩台關機、ephemeral、引用時間與語意、TC-18 DM／彙總畫面、TC-20 真按鈕及 TC-21 繁中回應仍需 YUI 親眼觀察；範本預設 null，不會自動勾選。
- 部署 commit 核對 checkout HEAD 並記 image ID；沒有 revision label 的映像還需 L09 建置對照證據。真 Hindsight recall schema、applier receipt、Presence intents、各組實際註冊 agent 名與 timing 尚待部署驗證；schema 不符或資料不足不會默認通過。

## 修改檔案

```text
.codex/codebase-safety.json
docs/delivery-S1.md
docs/evidence/S1/P2-validation.md
docs/evidence/S1/TC-14/checklist.md
docs/evidence/S1/TC-16/checklist.md
docs/evidence/S1/TC-17/checklist.md
docs/evidence/S1/TC-18/checklist.md
docs/evidence/S1/TC-19/checklist.md
docs/evidence/S1/TC-20/checklist.md
docs/evidence/S1/TC-21/checklist.md
ops/acceptance/README.md
ops/acceptance/collect.mjs
ops/acceptance/config.example.json
ops/acceptance/isolation.mjs
ops/acceptance/judge.mjs
ops/acceptance/negative-task.mjs
ops/acceptance/observations.example.json
ops/acceptance/run.mjs
ops/acceptance/tc-14.mjs
ops/acceptance/tc-16.mjs
ops/acceptance/tc-17.mjs
ops/acceptance/tc-18.mjs
ops/acceptance/tc-19.mjs
ops/acceptance/tc-20.mjs
ops/acceptance/tc-21.mjs
ops/acceptance/test/judge.test.mjs
ops/acceptance/test/runner.test.mjs
```
