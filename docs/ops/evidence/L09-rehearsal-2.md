# P-1／P-1b｜全套測試與第二輪 L-09 演練

日期：2026-11-18（Asia/Taipei）。原始基線：master `e93e18e6c7829a9c3f1c4b7693a9c0a213dddb37`；工作分支 `yuipan0611/codex-P1`。所有測試與修正都在此工作區執行，未修改 master、未 push、未操作真 VPS，也未讀取真 key/token。合成憑證僅在隔離測試資源內使用；本文件沒有 private 檔案內容、完整 inspect/env、原始 journal 或備份。

**最新結論：P-1b 已合併 master 0256ff5（含 P-2/P-3），全套 475 個 runner 案例 PASS、0 FAIL、0 SKIP，另以 race 模式重跑同一組 Go 13 項亦全過；L09 STEP 1～7 全部通過。Postgres 原 2/8 紅燈來自過時測試／fixture 清理，現為 10/0；正式 PG 程式與 migrations 未改。**

執行期間 PM 的 master 已前進到 `c19eb85`（P-2 驗收工具／文件、Groq key saver）；本分支與本輪證據鎖定派工起始的 `e93e18e`（符合 ≥e93e18e）。新增的 P-2 acceptance suites 不在此分支，沒有列為本輪通過；PM 合併時需保留其各自驗證與處理 `.codex/codebase-safety.json` 的加法衝突。本輪所列 client/bot/web/gateway/bridge/bank-proxy/validator 與部署程式未因這次 master 前進而另有服務實作差異。

## P-1b 最終階段：依 PM 補充合併含 P-3 的 master

PM 後續明確要求改合併最新 master（`704aa1f` 已含 P-3）；因此先保存並還原本工作區自己的未提交修正，再以 merge commit `4678bdc` 合併當時最新 `0256ff5`（含 `704aa1f`）。此補充取代最初「不合併 P-3」的限制。保留兩邊的安全 facts／測試行、P-1/P-3 全部 launch tests，以及 runbook 的 rehearsal 說明和 P-3 部署契約。

重疊 parser 的 `/` 修正只保留一版；合併後 `ops/l09_launch.py` 與 `0256ff5` 完全一致，保留 P-3 的 redirect 拒絕、HubBot identity 等後續行為，沒有用 P-1 舊檔覆蓋它們。P-3 的 `test_documented_groq_model_reaches_launch_step` 與 P-1 兩個模型／fixture 測試均保留，該模組共七項皆通過。合併後 `1afbba2` 已為祖先，這是 PM 補充授權的 master merge 結果。

P-3 同時新增第九份 `20261123000000_decision_mail_delivery.sql`（只擴充 decisions columns/constraint，不新增 RLS table）。八份 manifest 的測試立即因缺少這份預期檔案而失敗，證明不會默默接受 schema 漂移；明確將第九份加入預期清單後，Postgres **10 PASS／0 FAIL／0 SKIP**。仍精確核對九個 filename/SHA256、十五個 SQL receipt ID 和原 RLS=14／ACL。正式 Postgres/migrations 程式與最新 master 完全相同；本次修復仍僅在測試。

根因與不放寬斷言的依據見下方第一階段；其中「SQL 只計到 14」指的是舊的單位數 regex 漏掉 T10，SQL 實際仍是十五個 PASS。

### 最終全套套件

全部結果使用最新 merge `4678bdc`／master `0256ff5` 的來源，紀錄在本輪 `/tmp/hub-p1b-final`，不採用前述 c75838e 中間結果；npm locks 未改變。所有 Node／Python 案例都實際重跑，Go 一般／race 皆用 `-count=1` 停用結果快取。

| 套件 | PASS | FAIL | SKIP | exit |
|---|---:|---:|---:|---:|
| client unit（mail-client＋hub-hook） | 105 | 0 | 0 | 0 |
| client Mail integration | 8 | 0 | 0 | 0 |
| client hub-hook integration（15 秒 polling） | 5 | 0 | 0 | 0 |
| bot unit（含 P-3） | 72 | 0 | 0 | 0 |
| bot PG/Mail integration（含 P-3 store contract） | 16 | 0 | 0 | 0 |
| bot R-05 真 Mail/validator 決策重試 integration | 1 | 0 | 0 | 0 |
| web | 19 | 0 | 0 | 0 |
| gateway | 35 | 0 | 0 | 0 |
| bridge unit | 16 | 0 | 0 | 0 |
| bank-proxy | 26 | 0 | 0 | 0 |
| Python ops（含 P-3 安全回歸及兩邊 model tests） | 53 | 0 | 0 | 0 |
| Postgres integration（九份 migrations） | 10 | 0 | 0 | 0 |
| Go `go test -count=1 -v ./...` | 13 | 0 | 0 | 0 |
| Go race `CGO_ENABLED=1 go test -count=1 -race -v ./...` | 13 | 0 | 0 | 0 |
| lifecycle/auto/readiness/eval＋P-2 acceptance | 69 | 0 | 0 | 0 |
| lifecycle integration | 10 | 0 | 0 | 0 |
| memory/bridge 黑箱 integration（真 Hindsight＋本機 Ollama） | 17 | 0 | 0 | 0 |

Go 仍以官方 golang image、readonly source mount 與公開 module/build cache 執行；race 容器安裝 gcc/musl-dev，`go vet ./...` exit 0。一般 Go 實際輸出 `ok neighbor-hub/validator 3.422s`，race 輸出 `ok neighbor-hub/validator 14.375s`；這些是測試輸出，不作效能比較。十三個 Go 案例跨兩模式不當作二十六個不同案例。

命令：前述各套件命令相同；新增 R-05 為 `node --test bot/test/integration/decision-mail.test.mjs`。四個 Mail integration 依既有 MAIL_TEST_URL contract 使用各自全新 loopback Compose/Mail volume，且 R-05 額外建立自己的 Mail＋真 validator，結束都 down --volumes。memory/bridge 為 `node --test ops/test/memory.integration.test.mjs ops/test/memory-bridge.integration.test.mjs`；只用本機 Ollama 與合成資料，不用真 Groq key。

475 的合計包含 runner 父測試；同一組 Go 十三案例的額外 race 執行不重複計入。所有本輪隔離容器／volume 已由各 harness 清理，公開 Go module/build cache 保留供重現。

fixture owner 修正之後，額外 focused `python3 -m unittest ops.test.test_l09_llm_gateway ops.test.test_l09_compose -v` 8 PASS；所有原本 Postgres 九個子測試與父測試保留，並核對正式 PG/schema/launch 檔案相對 `0256ff5` 無 diff。`npm run build --prefix web`、Node/Bash/Python syntax、安全設定 strict validation、`git diff --check` 全部通過。


### 最終 L09（九份 migrations）

首次最新 master 演練：STEP 1/2 exit 0、ledger=9，STEP 3 正確拒絕 `unsafe owner/mode: hubbot.sender.json`。直接量測該合成來源為 uid/gid=10001、mode=600；原因是 P-1 舊 fixture 對 `*.sender.json` 無差別 chown，而 P-3 新的 HubBot 來源契約是 root:root/0600。只修 `ops/test/l09/setup.py`，讓新來源保留 bootstrap 原本的 root owner，其餘 ops sender 照舊；正式 `secret_file`/`put_secret` 權限檢查完全不變。該失敗 fixture 已刪除，新的完整演練使用新建隔離環境；八項 model/Compose focused tests 亦通過。

修正後從全新假 VPS 完整重跑，**overall exit 0**。同一份正式 driver 保持最新 master 的安全檢查；Caddy reload=1、Mail/HubClock rebuild 各 1、DB rebuild=0，並直接量測／比對 HubBot 兩份合成身份檔：

```text
hubbot_owner_check=PASS; source 0:0/0600; bot copy 10002:10002/0400; identical synthetic payload
MemAvailable_MiB=4556
restore_migrations=4
STEP 1 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_1_exit=0
migrations_total=9
STEP 2 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_2_exit=0
STEP 3 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_3_exit=0
STEP 4 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_4_exit=0
STEP 5 FAIL; Caddy validate failed; original site restored; reload NOT attempted
step_5_exit=1
PASS negative Caddy validate: zero reload; original hub site restored
STEP 5 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_5_exit=0
STEP 6 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_6_exit=0
STEP 7 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_7_exit=0
STEP 5 FAIL; step already PASS; do not replay (use journal evidence)
step_5_exit=1
measured_caddy_reload_count=1
measured_mail-a_rebuild_count=1
measured_hubclock_rebuild_count=1
measured_db_rebuild_count=0
groq_wiring=groq-api; openai/gpt-oss-120b; gateway-only read-only synthetic key; owner/mode/copy PASS
```

新加的第九份 migration 已 APPLY，重跑全 SKIP；首次 invalid Caddy 與最後 PASS-step replay 仍分別 exit 1，皆為預期拒絕，其餘七步每步 exit 0。systemd/Discord/Hindsight fixture 範圍和正式 Groq/TLS/實體裝置待真人驗收的限制同下方歷史說明。


## P-1b 第一階段（c75838e，已被後續 master 重驗取代）

本節為 PM 後續通知前的中間結果；下方 P-1/e93e18e 的紅燈與演練輸出保留為歷史。P-1b 先以 merge commit `4c7ed22` 合併當時 master `c75838e`，包含指定的 `c19eb85`／P-2 及其後的派工文件；`.codex/codebase-safety.json` 同時保留 P-1 與 P-2 的全部測試行和 facts，未用任一邊整份覆蓋。

### Postgres 根因與修正依據

合併後先重跑原測試：**2 PASS／8 FAIL／0 SKIP，exit 1**（8 failures 含父測試）。判定是驗證程式過時與 fixture 清理失敗，沒有正式程式回歸；本次沒有修改 `ops/postgres`、`deploy/postgres/*` 或 `supabase/*`。

- L-08 的 `0579487`／`1bb4aa6` 新增 `20261121000000_l08_group_boundaries.sql` 與 `20261122000000_l08_l05_decision_groups.sql`，使 migration ledger 從 6 變成 8，但 L-01 整合斷言未同步。測試現在明列這八份檔名，核對來源目錄沒有缺失或額外檔案，並逐筆比對 DB ledger 的 filename＋source SHA256；apply、全 SKIP、SQL rollback、checksum 拒絕、restart、restore 皆驗完整 manifest。
- **更正 P-1 的初步解讀**：SQL 本身實際輸出 **15** 個 PASS；舊 regex `T\d[a-z]?` 只能匹配一位數，漏掉 L-05 `eea91ed` 新增的 **T10**，所以只計到 14。保留十五項要求，改用 `T\d+[a-z]?` 並精確比對 `T1,T2,T3,T4,T5a,T5b,T6a,T6b,T7a,T7b,T7c,T7d,T8,T9,T10`，沒有把期望降低到 14。
- malformed-secret 子測試在舊 ledger 斷言中止，未恢復合成 app secret，才使下一個 TCP login 失敗。對故意破壞的密碼與 migration 副本加入 `finally` 還原；SQL rollback 也從任意 throw 收緊為必須是 **division by zero**，確保真的執行到交易內故障。
- 所有原本九個子測試與父測試均保留；原權限、RLS=14、audit 禁止修改、跨 DB 拒絕、checksum、rollback、restore、無密碼輸出與失敗備份不發布等要求未放寬。

修正後實際結果：**10 PASS／0 FAIL／0 SKIP，exit 0**，含真 TCP app login、SQL suite 的十五個 PASS、原文與 ACL/ledger 還原。

### P-3 重疊差異（僅比對，未合併）

`1afbba2` 的 `ops/l09_launch.py` 與本分支完全相同（`git diff --quiet 1afbba2 -- ops/l09_launch.py` exit 0）；重疊是 model allowlist 的這一行：

```diff
- valid_value = re.fullmatch(r'[A-Za-z0-9 ._-]{1,128}', v)
+ valid_value = re.fullmatch(r'[A-Za-z0-9 ./_-]{1,128}', v)
```

測試有差異：P-3 新增 `test_documented_groq_model_reaches_launch_step`，mock locks/step1 並檢查 main return 0；P-1 保有 `test_runbook_groq_model_is_accepted_by_launch_config`、fixture 實際選 Groq/backend/model 的檢查與真 Compose tmpfs 檢查。`git merge-base --is-ancestor 1afbba2 HEAD` exit 1；沒有 cherry-pick 或合併 P-3，留給 PM 處理。

### P-1b 全套重跑

環境與前輪相同，依 lockfile 安裝的依賴未改變；重跑使用 `/tmp/hub-p1b-checks` 的本輪獨立輸出，沒有沿用前輪 test logs。套件結果如下（PASS/FAIL 依 runner 計數，含其父測試；Go race 是同十三案例的另一次執行）：

| 套件／命令 | PASS | FAIL | SKIP | exit |
|---|---:|---:|---:|---:|
| client unit：`node --test client/test/mail-client.test.mjs client/test/hub-hook.test.mjs` | 105 | 0 | 0 | 0 |
| bot unit：`npm test --prefix bot` | 65 | 0 | 0 | 0 |
| web：`npm test --prefix web` | 19 | 0 | 0 | 0 |
| gateway：`node --test ops/llm-gateway/test/*.test.mjs` | 35 | 0 | 0 | 0 |
| bridge unit：`node --test ops/memory-bridge/test/*.test.mjs` | 16 | 0 | 0 | 0 |
| bank-proxy：`npm test --prefix ops/bank-proxy` | 26 | 0 | 0 | 0 |
| Python ops：`CADDY_BIN=<native Caddy 2.11.9> python3 -m unittest discover -s ops/test -v` | 39 | 0 | 0 | 0 |
| Postgres integration：`HUB_PG_PLATFORM=linux/arm64 node --test ops/test/postgres.integration.test.mjs` | 10 | 0 | 0 | 0 |
| L-07 Go：`go test -count=1 -v ./...` | 13 | 0 | 0 | 0 |
| L-07 Go race：`CGO_ENABLED=1 go test -count=1 -race -v ./...` | 13 | 0 | 0 | 0 |
| lifecycle/auto/readiness/eval＋P-2 acceptance：`node --test ops/lifecycle/test/lifecycle.test.mjs ops/lifecycle/test/auto-mode.test.mjs ops/test/readiness.test.mjs ops/eval/test/*.test.mjs ops/acceptance/test/*.test.mjs` | 69 | 0 | 0 | 0 |

69 項中包含 P-2 新增的 21 項 judge/runner 測試；它們使用 offline／本機 fixture，沒有 `--live` 或正式驗收操作。

Go 使用同一官方 `golang:1.27.4-alpine` digest 與公開 module/build cache，但以 `-count=1` 停用**結果快取**；一般模式輸出 `ok neighbor-hub/validator 0.891s`，race 模式輸出 `ok neighbor-hub/validator 3.303s`，`go vet ./...` exit 0。初次 race 因容器未安裝 gcc 而 exit 1；安裝 gcc/musl-dev 後再以 `-count=1` 完整重跑成功，沒有把 cached PASS 當作本次新執行的證據。

這一階段的 Mail 整合四檔也通過（8／5／10／14）；其後收到 PM 的最新 master 指示，故以下最終結果全部改在含 P-3 的來源上重跑，不把中間結果充作最終驗證。

`npm run build --prefix web`、`node --check ops/test/postgres.integration.test.mjs`、`bash -n`、安全設定 strict validation 與 `git diff --check` 均通過。P-1/P-2 的 safety test rows/facts 另以兩個父版本逐項驗證皆保留；Postgres 原九個子測試的名稱與順序也逐項比對不變。


### P-1b 合併後 L09

`L09_KEEP_FAILED=1 bash ops/test/l09-dry-run.sh` 在合併後來源上完整重跑，**exit 0**，本次沒有降低任何門檻或中斷後重播已 PASS 的步驟。實測 Caddy reload=1、Mail rebuild=1、HubClock rebuild=1、DB rebuild=0；Groq backend/model、gateway-only readonly synthetic key 與 owner/mode/copy 檢查全部通過。

```text
launch_driver_sha256_match=true; sha256=cff29e47b7d49fbad40b89c691177fe264e939d8b86870a048766f7c5cf572a2
MemAvailable_MiB=4166
docker_free_GiB=404
restore_migrations=4
STEP 1 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_1_exit=0
migrations_total=8
STEP 2 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_2_exit=0
STEP 3 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_3_exit=0
STEP 4 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_4_exit=0
STEP 5 FAIL; Caddy validate failed; original site restored; reload NOT attempted
step_5_exit=1
PASS negative Caddy validate: zero reload; original hub site restored
caddy_validate=PASS (all sites, as caddy user)
launch_reload_count=1
STEP 5 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_5_exit=0
STEP 6 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_6_exit=0
STEP 7 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_7_exit=0
STEP 5 FAIL; step already PASS; do not replay (use journal evidence)
step_5_exit=1
measured_caddy_reload_count=1
measured_mail-a_rebuild_count=1
measured_hubclock_rebuild_count=1
measured_db_rebuild_count=0
groq_wiring=groq-api; openai/gpt-oss-120b; gateway-only read-only synthetic key; owner/mode/copy PASS
```

systemd／Discord／Hindsight provider 的 fixture 範圍、gateway 輕量測試 runtime 及正式 Groq/TLS/實體裝置尚未驗收的限制，均與下方 P-1 記錄相同；此演練不使用真 VPS／真 key。


## P-1 歷史：修正與 TDD

影響範圍：L09 非秘密設定解析、假 VPS 測試準備與證據、部署 runbook；不修改 migrations、認證契約、正式 Compose 網路拓樸或其他 worktree。部署程序有 root 操作，風險以中等處理；保留原 source fingerprint、全域鎖、Caddy reload barrier 與保護容器身份檢查。

1. `ops/l09_launch.py` 的 model allowlist 原先拒絕 `/`，因此直接照 runbook 寫 `HUB_LLM_UPSTREAM_MODEL=openai/gpt-oss-120b` 會在 STEP 1 報 `invalid/non-allowlisted non-secret config`；只增加 model 名稱中的 `/`。
2. `ops/test/l09/setup.py` 原先選 `HUB_LLM_BACKEND=disabled`，不能證明 Groq 接線；改用 `groq-api` 與 `openai/gpt-oss-120b`，保留合成 Groq key，僅測 liveness，不呼叫 provider。
3. `ops/test/l09-dry-run.sh` 印出每次 step invocation 的 exit code；`ops/test/l09/verify.py` 從真 Docker daemon creation events 計數 Mail／HubClock／DB，核對 Caddy reload 計數、Groq runtime 設定、key 副本 owner/mode、readonly mount 與 consumer 隔離。打包排除 `spikes/`。
4. 實際 STEP 3 暴露 gateway 的 `tmpfs: [/tmp:rw,nosuid,noexec,size=64m]` 被 YAML 拆成四項，Docker 報 `invalid mount path`。先新增 `test_l09_compose.py` 以真 Compose config 證明 FAIL，再加引號，七項 L09 focused tests 全過；保留原本 nosuid、noexec、64 MiB 上限。
5. runbook 原有 `~/.config/hub-llm/groq.key` → VPS `private/groq.key` SCP、Discord `~/.config/hub-discord/bot.token` → `private/discord.token`、gateway-only provider key 與無 Anthropic 必要條件均保留；更新本輪證據連結與服務數。

```text
python3 -m unittest ops.test.test_l09_llm_gateway -v
修正前：6 tests，4 PASS，2 FAIL
- test_runbook_groq_model_is_accepted_by_launch_config:
  'config accepted' not found in 'STEP 1 FAIL; invalid/non-allowlisted non-secret config'
- test_dry_run_uses_the_production_groq_backend_and_model:
  fixture config still selected HUB_LLM_BACKEND=disabled
修正後：6 tests，6 PASS，0 FAIL
```

## P-1 歷史測試結果

執行環境：macOS arm64、Node v24.18.0、Python 3.14.7、Docker Engine 29.9.3；npm dependencies 依三份 lockfile 以 `npm ci` 安裝。Go 宿主沒有安裝，使用官方 `golang:1.27.4-alpine`（digest `sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280`），唯讀掛載本分支 `server/validator`。

| 套件／命令 | PASS | FAIL | SKIP | exit |
|---|---:|---:|---:|---:|
| client unit：`node --test client/test/mail-client.test.mjs client/test/hub-hook.test.mjs` | 105 | 0 | 0 | 0 |
| bot unit：`npm test --prefix bot` | 65 | 0 | 0 | 0 |
| web：`npm test --prefix web` | 19 | 0 | 0 | 0 |
| gateway：`node --test ops/llm-gateway/test/*.test.mjs` | 35 | 0 | 0 | 0 |
| bridge unit：`node --test ops/memory-bridge/test/*.test.mjs` | 16 | 0 | 0 | 0 |
| bank-proxy：`npm test --prefix ops/bank-proxy` | 26 | 0 | 0 | 0 |
| Python ops：`CADDY_BIN=<native Caddy 2.11.9> python3 -m unittest discover -s ops/test -v` | 39 | 0 | 0 | 0 |
| L-07 Go：`go test -v ./...` | 13 | 0 | 0 | 0 |
| L-07 Go race：`CGO_ENABLED=1 go test -race -v ./...` | 13 | 0 | 0 | 0 |
| lifecycle unit＋readiness＋eval：`node --test ops/lifecycle/test/lifecycle.test.mjs ops/test/readiness.test.mjs ops/eval/test/*.test.mjs` | 34 | 0 | 0 | 0 |
| auto mode：`node --test ops/lifecycle/test/auto-mode.test.mjs` | 14 | 0 | 0 | 0 |
| Postgres integration：`HUB_PG_PLATFORM=linux/arm64 node --test ops/test/postgres.integration.test.mjs` | 2 | 8 | 0 | 1 |

| 整合套件 | PASS | FAIL | SKIP | exit |
|---|---:|---:|---:|---:|
| client Mail integration | 8 | 0 | 0 | 0 |
| client hub-hook integration（真 15 秒 polling，單機模擬 Mac/Windows） | 5 | 0 | 0 | 0 |
| lifecycle integration | 10 | 0 | 0 | 0 |
| bot PG＋Mail integration | 14 | 0 | 0 | 0 |

早期 Python 執行中的 Docker Caddy wrapper 曾因漏傳 `caddy` executable 回 exit 127；修正 wrapper 後通過，最後另以原生 Caddy 2.11.9 跑完整 39 項，沒有 skip。

以上四個整合檔依序使用各自全新 Compose project／Mail volume、loopback 動態 port，藉既有 `MAIL_TEST_URL`／`MAIL_TEST_ENV_FILE` 測試介面運行；bot 同時建立自己的真 Postgres。每檔完成都 `down --volumes --remove-orphans`。命令為 `node --test <file>`；依序為 `client/test/mail-client.integration.test.mjs`、`client/test/hub-hook.integration.test.mjs`、`ops/lifecycle/test/lifecycle.integration.test.mjs`、`bot/test/integration/pg-mail.test.mjs`，沒有使用 `spikes/` binary。

受 gateway tmpfs 修正影響的黑箱套件另完整重跑：

| 命令 | PASS | FAIL | SKIP | exit |
|---|---:|---:|---:|---:|
| `node --test ops/test/memory.integration.test.mjs ops/test/memory-bridge.integration.test.mjs` | 17 | 0 | 0 | 0 |

其中 L-02 10 項、L-02b bridge 7 項（皆含父測試）。使用本機 Ollama qwen2.5:7b 與真 Hindsight 1.2.1；合成資料原文、跨 bank 拒絕、撤銷、備份、Hindsight 停止後 pending／恢復 reindex、相同 document ID 更新、gateway daily cap=0 的 pending／恢復、第二 writer standby 均通過，未使用 Groq 真 key。初次同時執行結果為 12 PASS／5 FAIL，含 Hindsight 重啟 readiness timeout／connection refused、gateway 的錯誤 tmpfs 掛載及後續索引計數失敗；修正 tmpfs 後的完整重跑為上述 17 PASS，未隱藏首次失敗。

```text
Memory/bridge final: tests 17; pass 17; fail 0; skipped 0; exit 0
DAILY_LIMIT: pending; provider invocation count remains 0
Recover/reindex: indexed; original text preserved
```

Go 可由專案根目錄重現（module/build cache 僅保存公開依賴與編譯結果）：

```sh
docker run --rm \
  --mount "type=bind,src=$PWD/server/validator,dst=/src,readonly" \
  --mount type=volume,src=hub-p1-gomod,dst=/go/pkg/mod \
  --mount type=volume,src=hub-p1-gocache,dst=/root/.cache/go-build \
  -w /src golang:1.27.4-alpine \
  sh -c 'apk add --no-cache gcc musl-dev >/dev/null && go test -v ./... && CGO_ENABLED=1 go test -race -v ./... && go vet ./...'
```

Go 的 13 個 top-level tests 各跑一次一般模式及 race 模式，不將兩次執行相加冒充不同案例；`go vet ./...` 亦 exit 0。官方 Alpine image 預設無 C compiler，初次直接 `go test -race` exit 2：`go: -race requires cgo; enable cgo by setting CGO_ENABLED=1`；在測試容器安裝 gcc/musl-dev 後，使用同一 module/build cache，race 與 vet 全過。沒有遇到 proxy.golang.org 錯誤，無需切 `GOPROXY=direct`。

```text
一般 Go：PASS; ok neighbor-hub/validator 0.457s
race Go：PASS; ok neighbor-hub/validator 2.761s
go vet ./...：exit 0，無診斷
```

額外 Postgres 整合測試為紅燈；8 個 failure 含 7 個子測試與 1 個父測試，不等同 8 個獨立產品缺陷。此檔仍將 migration ledger 寫死為 `6`，目前有 `8`；malformed-secret 子測試在錯誤的 ledger 斷言中止，未走到恢復其合成 app secret，造成後續 TCP login 失敗。SQL suite 的計數也仍預期 `15`，實際有 `14` 個 `Tn PASS`；restart／restore 再次撞上 ledger `8 != 6`。這些 assertion／fixture 清理問題在本輪範圍外，保留失敗且未為求全綠修改它們；PM 應另派修復並重跑，再解除全測試閘門。

```text
L-01 integration: tests 10; pass 2; fail 8; skipped 0; exit 1
migrations/restart/restore: actual '8', expected '6'
SQL receipt count: actual 14, expected 15
TCP app login: password authentication failed for user "hub_app"
```

## L-09 Docker 假 VPS

重現：`L09_KEEP_FAILED=1 bash ops/test/l09-dry-run.sh`。本機 DinD 容器沒有 host Docker socket、host ports 或正式資料／秘密掛載；結束後刪除本輪隔離容器與匿名 volume。

validator、bank-proxy、web 由外層 Docker 從同份來源建置後載入；gateway 使用 `Dockerfile.test` 的輕量 runtime，省略歷史 Gemini/Antigravity CLI 安裝，Groq adapter 仍為正式來源，沒有把此結果當成正式 gateway image 建置驗收。

真實執行：Docker Compose、PG18/pgvector、4→8 migrations、checksum SKIP、備份與隔離 pg_restore、Mail、HubClock、validator、bank-proxy、web、Groq gateway adapter、Caddy validate/reload、Linux owner/mode。systemd adapter、Discord bot process、Hindsight provider 為明確 fixture；未驗 systemd sandbox/timer wake、Discord/OAuth、Groq API／繁中品質／配額、Hindsight 模型與尖峰 RAM、正式 TLS 或實體裝置。

執行中曾保留以下失敗，沒有當成通過或降低閘門：

| 嘗試 | 結果與處理 |
|---|---|
| 1 | setup 在 nested apk 遇 Alpine DNS transient error，exit 1，尚未進 STEP 1；fixture 改用已安裝 Python/Bash 的本機 VPS image。 |
| 2 | STEP 1/2 exit 0，STEP 3 的 nested build 無 DNS answer；診斷後由執行者刪除此隔離 fixture，中止 invocation exit 137，未宣稱 STEP 3 PASS。bank-proxy/web 改由外層從相同來源建置、save/load，與既有 validator 模式一致。 |
| 3 | STEP 1/2 exit 0，STEP 3 exit 1；Docker 明報 `invalid mount path: 'noexec' mount path must be absolute`，TDD 修正 gateway tmpfs。 |
| 4 | 同時執行兩套真 Hindsight/Ollama 整合測試時，MemAvailable=3206 MiB，STEP 1 正確 fail-closed／exit 1（門檻 3584 MiB）；未調低門檻，清除該 fixture，另起完整演練並保留相同資源門檻。 |

前三次失敗／中止 fixture 與第四次資源閘門 fixture 均已刪除；只有本輪建立的隔離資源被清理。

第 5 次完整演練 **exit 0**；執行時曾在 image 載入階段暫停本輪 harness，待一套 Hindsight 測試釋放資源後繼續，沒有更動部署 driver 或資源閘門。STEP 1 量得 MemAvailable=4624 MiB、Docker free=406 GiB。

| Invocation | exit | 結果 |
|---|---:|---|
| STEP 1 | 0 | 完整備份、4 migrations 的隔離 restore |
| STEP 2 | 0 | 4 SKIP＋4 APPLY，重跑皆 SKIP，ledger=8；秘密副本與跨 DB 隔離 |
| STEP 3 | 0 | 真 Groq gateway adapter liveness、consumer 啟動與 web 檢查 |
| STEP 4 | 0 | 唯一 Mail/HubClock 維護窗，validator 接管 loopback |
| STEP 5（故意破壞 Caddy） | 1 | 預期拒絕、還原 site、零 reload |
| STEP 5（有效 Caddy） | 0 | 完整 validate、唯一 reload、公開 auth/probe |
| STEP 6 | 0 | consumers、排程 adapter、含兩 DB 的備份 |
| STEP 7 | 0 | 九服務 running、restart=0、OOM=false |
| STEP 5（PASS 後重播） | 1 | 預期拒絕；reload 仍為 1 |

實測：**Caddy reload=1、Mail 重建=1、HubClock 重建=1、DB 重建=0**。daemon creation events 為直接計數，並非只比較最後容器 ID；每段另有 ID/StartedAt 保護。runtime Groq backend/model、唯讀 provider key mount、10004:10004/0600 副本、來源/副本相等及 bot/bridge/Hindsight/bank-proxy 無 provider key mount 全部通過。host 與假 VPS 的部署 driver hash 相同：

```text
launch_driver_sha256_match=true; sha256=cff29e47b7d49fbad40b89c691177fe264e939d8b86870a048766f7c5cf572a2
```

以下為 driver／驗證器的完整非秘密證據（省略 setup 的 build/pull progress）：

```text
FIXTURE baseline: real PG four migrations + Mail + HubClock + Caddy; synthetic credentials only
office_http=200
MemAvailable_MiB=4624
docker_free_GiB=406
baseline=mail-a+hubclock+db identities recorded
restore_migrations=4
backup_restore=full archive + hash + real isolated pg_restore PASS
protected_containers=IDs+StartedAt unchanged
STEP 1 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_1_exit=0
protected_containers=IDs+StartedAt unchanged
migration=SKIP 20261117000000_compat_supabase_roles.sql
migration=SKIP 20261117000100_hub_core_tables.sql
migration=SKIP 20261117000200_hub_rls_and_grants.sql
migration=SKIP 20261118000000_hub_clock_align_h05.sql
migration=APPLY 20261119000000_l03_discord_bot.sql
migration=APPLY 20261120000000_l05_decisions.sql
migration=APPLY 20261121000000_l08_group_boundaries.sql
migration=APPLY 20261122000000_l08_l05_decision_groups.sql
migrations_total=8
secrets_and_db=private copies; owner linked; hindsight provisioned; cross DB CONNECT denied
protected_containers=IDs+StartedAt unchanged
STEP 2 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_2_exit=0
protected_containers=IDs+StartedAt unchanged
new_services=gateway liveness only (not LLM readiness); Hindsight healthy; bank created; bank-proxy healthy; explorer.js 200; bot config OK
protected_containers=IDs+StartedAt unchanged
office_http=200
STEP 3 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_3_exit=0
protected_containers=IDs+StartedAt unchanged
office_http=200
protected_recreation=mail-a: remove raw host port + disable images; hubclock: URL now validator (one each)
office_http=200
STEP 4 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_4_exit=0
protected_containers=IDs+StartedAt unchanged
office_http=200
STEP 5 FAIL; Caddy validate failed; original site restored; reload NOT attempted
step_5_exit=1
PASS negative Caddy validate: zero reload; original hub site restored
protected_containers=IDs+StartedAt unchanged
office_http=200
caddy_validate=PASS (all sites, as caddy user)
memory_auth=own active token reaches bank-proxy DB; foreign bank 403
office_http=200
launch_reload_count=1
DB_authority=MVP Mac+Windows readiness 200; unauth MCP/memory 401; UI+explorer 200; API 401
protected_containers=IDs+StartedAt unchanged
STEP 5 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_5_exit=0
protected_containers=IDs+StartedAt unchanged
backup_contents=hub+hindsight hashes verified; bridge state directory present
consumers=bot+memory-bridge started; group-a timer active; legacy writers remain disabled; full backup success
task_GitHub=token absent: E-GITHUB expected; TC-19 success path PENDING
office_http=200
protected_containers=IDs+StartedAt unchanged
STEP 6 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_6_exit=0
protected_containers=IDs+StartedAt unchanged
office_http=200
service_memory-bridge=running; restart=0; OOM=false
service_bot=running; restart=0; OOM=false
service_hubclock=running; restart=0; OOM=false
service_validator=running; restart=0; OOM=false
service_mail-a=running; restart=0; OOM=false
service_web=running; restart=0; OOM=false
service_bank-proxy=running; restart=0; OOM=false
service_hindsight=running; restart=0; OOM=false
service_llm-gateway=running; restart=0; OOM=false
technical_deployment=PASS; real Discord/OAuth/TC-14 VPS/TC-16..21 and peak RAM still require delivery-S1 evidence
STEP 7 PASS; evidence=/var/lib/neighbor-hub/l09/journal.json
step_7_exit=0
STEP 5 FAIL; step already PASS; do not replay (use journal evidence)
step_5_exit=1
measured_caddy_reload_count=1
measured_mail-a_rebuild_count=1
measured_hubclock_rebuild_count=1
measured_db_rebuild_count=0
groq_wiring=groq-api; openai/gpt-oss-120b; gateway-only read-only synthetic key; owner/mode/copy PASS
PASS one real Caddy reload across launch; replay refused; container preservation checked each step
NOT TESTED: real systemd sandbox/timer wake, Discord/OAuth/Groq API, full Hindsight model/RAM, TLS, TC14 VPS, physical devices
```


## P-1 歷史：當時的交付狀態

`bash -n`、Python `py_compile`、`.codex/codebase-safety.json` strict validation、`git diff --check` 與 `npm run build --prefix web` 均已通過。全部本輪假 VPS 與整合測試的容器／volume 已由各 harness 清理；Go 的公開 module/build cache 保留供重現。當時 Postgres 待修事項已由上方 P-1b 處理；真 key smoke、S1 正式人工驗收仍由 PM 排定，本機測試結果不代表真 VPS 部署或正式驗收已完成。
