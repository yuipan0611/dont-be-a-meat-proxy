# L-02b：Mail → Hindsight 索引 bridge（GAP-16）

2026-11-18 L09 更新：VPS 已部署，LLM 使用共用 Groq gateway。下文原始部署與模型測試為歷史紀錄；正式順序以 [L09 runbook](runbook-L09-launch-deploy.md) 為準。兩端 client 必須更新 runtime 檔案並設定 `memory_agent`，舊 client 只加欄位仍不會 CC。已確認的 #89 案例與待 PM 核准的回填方案見 [索引診斷](evidence/L09-memory-bridge-89.md)。

> 2026-11-17 F-11 更新：正式 LLM 呼叫已改經共用 request-count gateway；本文 Anthropic／USD 設定為歷史紀錄。個人 Gemini CLI OAuth 已有官方停用公告，請依 [F-11 調研與部署設計](../research/F-11-gemini-subscription-backend.md) 的 backend／條款／隱私限制操作；目前預設 disabled。

2026-11-17，swe-Ben。**本機驗證完成，VPS 未部署**。依據：SDS API-04（唯一 bridge）、GAP-16、`docs/ops/runbook-L02-memory.md`。

## 1. 一句話

交接與決策照舊只寄一次 Mail（Mail 是正式紀錄）。client 在寄 `handoff`／`decision` 時多 CC 一個 Mail agent「MemoryBridge」。bridge 從自己的收件匣讀到後，把**原文**寫進 Hindsight（`document_id = mail-<Mail ID>`），寫成功才記 `indexed`。agent 不直接寫 Hindsight（bank-proxy 本來就只給唯讀工具）。

```
agent ──send(handoff/decision, cc MemoryBridge)──▶ Mail（保存＝耐久事件）
                                                      │ 收件匣事件（cursor）
                                                      ▼
                       memory-bridge：同一交易寫 ingest 紀錄＋cursor ──▶ retain（sync）──▶ Hindsight
                                     （pending → in_flight → indexed｜pending｜unknown｜error）
                                                                       │ LLM
                                                                       ▼
                                                           bank-proxy 的 LLM gateway（每日 0.50 USD）
```

## 2. 狀態與重試（`ops/memory-bridge/bridge.mjs`）

| 狀態 | 意思 | 下一步 |
|---|---|---|
| `pending` | 已排入，或上次失敗但可重試（Hindsight 連不上、5xx、**每日額度用完**、429） | 依退避（30 秒起倍增，上限 15 分鐘）重試；記 `lastError`、`lastAttemptAt`、`attempts` |
| `in_flight` | 正在 retain（已先寫進狀態檔） | 程式中斷時，下一輪改成 `unknown` |
| `unknown` | 送出了但結果不明（逾時、連線中斷、程式當掉） | **先查同一個 document ID**：Hindsight 有、且原文 sha256 一致 → 直接 `indexed`；沒有 → 用同一個 document ID 再 retain |
| `indexed` | Hindsight 已存原文 | — |
| `error` | 4xx，或 Mail 原文的 sha256 和排入時不同 | 不自動重試；查原因後 `reindex <Mail ID>` |

- **原文**：retain 前一定重新從 Mail 讀原文並核對 sha256；索引的是 envelope 的 `text`（逐字），`metadata` 帶 `mail_id`、`from`、`kind`、`created_ts`、`thread_id`、`summary`。
- **按 Mail ID 重跑**：`node ops/memory-bridge/main.mjs reindex <id>`（已有紀錄就改回 pending；沒有紀錄就從 Mail 讀那則訊息補建，舊 client 沒 CC 的交接也能補；非 handoff／decision 要加 `--force`）。
- **不是 exactly-once**：同一個 document ID 重寫的行為見 §4；寫兩次會收斂成一份文件，但萃取出的記憶會重新產生。
- 狀態檔沿用 HubClock 的 `ops/lifecycle/store-file.mjs`（租約 lock、fencing、cursor、已處理 Mail ID），在 bridge 自己的目錄。只能一個 writer；手動 `once`／`reindex` 在服務運行時會 standby（exit 3）。

## 3. 部署（PM 依此做；我沒有登入 VPS）

前置：L-02 已部署（`neighbor-hub-memory` 在跑）。

```bash
cd /opt/neighbor-hub
# 1) 註冊 MemoryBridge（已存在的註冊保留，不輪替）
/opt/neighbor-hub/ops/bootstrap            # 會多一行 BOOTSTRAPPED role MemoryBridge: <名字>
python3 -c "import json;print(json.load(open('/var/lib/neighbor-hub/private/memorybridge.sender.json'))['agentName'])"
# 2) tenant key 給 bridge 一份（擁有者＝HubClock 憑證的擁有者，600）
OWNER=$(stat -c %u:%g /var/lib/neighbor-hub/private/hubclock.sender.json)
install -m 600 -o "${OWNER%%:*}" -g "${OWNER##*:}" /var/lib/neighbor-hub/private/memory/hindsight/hindsight-api.key /var/lib/neighbor-hub/private/memorybridge.hindsight-api.key
install -d -m 700 -o "${OWNER%%:*}" -g "${OWNER##*:}" /var/lib/neighbor-hub/memory-bridge
# 3) 啟動（和 mail-a、HubClock 同一個 project）
HUB_OPS_UID=${OWNER%%:*} HUB_OPS_GID=${OWNER##*:} docker compose -f deploy/compose.yaml \
  -f deploy/hubclock/compose.hubclock.yaml -f deploy/memory-bridge/compose.bridge.yaml up -d memory-bridge
docker compose -f deploy/compose.yaml -f deploy/hubclock/compose.hubclock.yaml -f deploy/memory-bridge/compose.bridge.yaml logs --tail 5 memory-bridge   # 每 15 秒 "ev":"tick"
```

4) 兩台電腦先更新同一版本的 `client/hub-hook.mjs`、`client/mail-client.mjs` 與 `ops/lifecycle/protocol.mjs`，保留原設定、憑證與 outbox。再在各專案的 `hub-client.json` 加 `"memory_agent": "<上面印出的名字>"`。只加欄位不會讓舊版 client 取得自動 CC 功能。沒設就不 CC，行為與 L-02 前相同。
5) 已存在的交接補索引：對每個要補的 Mail ID 跑
   `docker compose … run --rm --no-deps memory-bridge node /app/ops/memory-bridge/main.mjs reindex <id>`（服務運行時會 standby，先 `stop memory-bridge` 再跑，跑完再 `start`）。
6) 檢查：`… run --rm --no-deps memory-bridge node /app/ops/memory-bridge/main.mjs status` → `byStatus`、`lastIndexedAt`、`notIndexed`（含錯誤與下次重試時間）。
7) 備份：state 目錄 `/var/lib/neighbor-hub/memory-bridge` 跟 HubClock state 一起備份（H-06）。遺失也不會丟資料：Mail 是紀錄，可重建 cursor 後用 `reindex` 補。

## 4. Hindsight 1.2.1 黑箱結果（同一個 document_id）

見 §5 實測紀錄；結論寫在這裡給 bridge 的重試設計用：

- 同一 document ID、同一原文再 retain：文件數 1→1，記憶數 4→4（**替換**，不是疊加）。
- 同一 document ID、不同原文：文件數 1→1，`original_text` 被**取代**成後寫的內容，舊文件萃取的 4 筆記憶也一起換成新內容的 1 筆。
- LLM 失敗（gateway 每日額度 429）時，sync retain 回 HTTP 500「Fact extraction failed … RateLimitError 429」，而且**整份文件都不存**（GET document 404）——沒有半套。
- 所以「結果不明就再寫一次」會收斂成 Mail 的原文；bridge 也用這點在被外部改寫時以 `reindex` 寫回 Mail 原文。

## 5. 實測紀錄

2026-11-17，Apple Silicon、Docker Desktop；真 Mail（`mcp_agent_mail_rust` 固定 digest，amd64 模擬）、L-01 Postgres、Hindsight 1.2.1、bank-proxy／gateway、bridge 容器（本 overlay）；LLM＝本機 Ollama qwen2.5:7b。`node --test ops/test/memory-bridge.integration.test.mjs` → **7/7 pass**（469 秒）：

| 情境 | 結果 |
|---|---|
| bootstrap | 多註冊 MemoryBridge；重跑 `RETAINED`，不輪替 |
| Hindsight 停止時收到交接 | `pending`，`lastError={kind:unreachable, ENOTFOUND}`，有 `lastAttemptAt` |
| Hindsight 恢復＋`reindex <id>` | `indexed`；Hindsight 的 `original_text` sha256＝Mail 原文（TC-21 fixture 1,500 字）；metadata 帶 mail_id／from／kind／created_ts／thread_id；retain 54 秒（本機模型） |
| 同 document ID 黑箱 | `{"before":{"documents":1,"memories":4},"sameAgain":{"documents":1,"memories":4},"different":{"documents":1,"memories":1},"original_text_replaced":true}`；之後 `reindex` 寫回 Mail 原文，sha256 一致 |
| 每日額度用完（gateway cap 1 µUSD、Hindsight 用 anthropic provider） | bridge `pending`（500 + RateLimitError 429 原因）；Hindsight 沒存文件（404）；gateway `spentMicros=0`、log 有 `budget_refused`（沒送出）；改回可用後 `reindex` → `indexed`，原文一致 |
| 重啟／第二個 writer | 新容器讀到同一份 state（cursor、2 筆 indexed）；服務運行時手動 `once` → exit 3 standby |

單元測試：`node --test ops/memory-bridge/test/*.test.mjs` → 16/16（含：只收 handoff／decision、退避上限、unknown 已存→不重寫、unknown 未存→查後重寫、程式中斷 in_flight→下一輪先查、4xx→error＋reindex、Mail 原文被改→error、重啟不重收、重複事件去重）。

## 6. 未做／限制

- 真 Anthropic key 還沒有：超額路徑用真 gateway（上限設 1 µUSD）＋Hindsight 的 anthropic provider 驗證「先拒絕、不送出」；成功路徑用本機 Ollama。Haiku 5.5 的萃取品質與實際花費未測。
- 只索引 `handoff`、`decision`。`help`／`task` 不進記憶（SDS：交接與決策）。
- 撤回／刪除 Mail（上線批次不做撤回）不會連動刪除 Hindsight 文件；到期清除另票。
- bridge 讀 Mail 用自己的收件匣；client 沒設 `memory_agent` 時不會 CC，需要 `reindex` 補。

## 7. Discord 以前的聊天紀錄回填（設計文件 §4.7）

把專案頻道以前的聊天放進同一個群組 bank，Agent 中途加入也讀得到。仍然只有 bridge 寫 Hindsight。

- 程式：`ops/memory-bridge/discord-history.ts`，指令 `main.mjs discord-backfill --channel <id>… [--dry-run]`。
- 一個頻道一天一份文件，`document_id` 是 `discord-<頻道 id>-<台北日期>`，開頭寫明頻道、日期，並提醒「以前的聊天可能過時，以最新狀態為準」。重跑會覆蓋同一份文件；內容沒變的日子不再送（state 存在 `<data-dir>/discord-backfill.json`）。
- 送出前先遮蔽：Mail 的金鑰規則再加 Discord／Slack／AWS／Google key、JWT、Bearer、Discord webhook、網址裡的 `?token=`／`?code=` 等參數、`密碼：…` 與 JSON `"password": "…"` 這類標籤值（引號內整段）、身分證字號、通過 Luhn 檢查的卡號。email 和電話保留原樣（Yui 2026-12-10：誰在什麼時候說了什麼都重要，隊友也需要彼此的聯絡方式）。每則訊息都是「時間＋發言者＋原文」，不做摘要。提及改成 @名字，不留 Discord id。bot 自己的訊息和系統訊息不收（通知本來就從 Mail 進記憶）。
- 只收 `DISCORD_GUILD_ID` 這個伺服器的頻道；別的伺服器的頻道直接拒絕。
- 服務運行時（`run`）若有設定頻道與 token，每 `BRIDGE_DISCORD_INTERVAL_H`（預設 6）小時重抓一次，新聊天也會進去；失敗 15 分鐘後再試，不影響 Mail 索引。

前置（要人做）：

1. Discord Developer Portal → yui貓 的 Application → Bot → 打開 **Message Content Intent**。每次回填前 bridge 會先向 Discord 確認這個 Application 有沒有開（`/applications/@me` 的 flags），沒開就報 `DISCORD_MESSAGE_CONTENT_INTENT_OFF`，不會寫入，也不會蓋掉已經存好的紀錄。
2. yui貓 在每個專案頻道要有 View Channel 與 Read Message History。少了 Read Message History 時 Discord 只會回空的歷史；bridge 看到空歷史會記 `discord_history_empty`，保留已經存好的文件，不會當成全部刪除。

部署：

```bash
cd /opt/neighbor-hub
OWNER=$(stat -c %u:%g /var/lib/neighbor-hub/private/memorybridge.sender.json)
# bot token 給 bridge 一份唯讀副本（擁有者＝bridge，600）；路徑看 deploy/bot 的 DISCORD_TOKEN_FILE 來源
install -m 600 -o "${OWNER%%:*}" -g "${OWNER##*:}" <bot 的 discord.token> /var/lib/neighbor-hub/private/memorybridge.discord.token
export DISCORD_GUILD_ID=<伺服器 id> BRIDGE_DISCORD_CHANNELS=<頻道 id>,<頻道 id>
F="-f deploy/compose.yaml -f deploy/hubclock/compose.hubclock.yaml -f deploy/memory-bridge/compose.bridge.yaml -f deploy/memory-bridge/compose.discord-history.yaml"
# 先試跑（不寫 Hindsight）：服務運行時會 standby，所以先停
HUB_OPS_UID=${OWNER%%:*} HUB_OPS_GID=${OWNER##*:} docker compose $F stop memory-bridge
HUB_OPS_UID=${OWNER%%:*} HUB_OPS_GID=${OWNER##*:} docker compose $F run --rm --no-deps memory-bridge \
  node /app/ops/memory-bridge/main.mjs discord-backfill --dry-run    # 每個頻道一行 discord_channel_done
# 正式啟動：第一個 tick 後就會回填，之後每 6 小時
HUB_OPS_UID=${OWNER%%:*} HUB_OPS_GID=${OWNER##*:} docker compose $F up -d memory-bridge
docker compose $F logs --tail 20 memory-bridge | grep discord_
```

驗收（§4.7）：問 Agent 一個只有以前聊天才知道的問題（例如之前定的資料格式或分工），它答得出來並說得出是哪個頻道、哪一天講的。

限制：Discord 私訊、討論串（thread）、沒給 bot 權限的頻道都不收；每次重抓都讀整個頻道歷史，所以改過或刪掉的訊息會在下次重抓時更新當天文件；一整天都被刪光時，會用「這天的聊天已全部刪除」覆蓋同一份文件，Hindsight 從舊內容萃取的記憶隨之重算。回填全程用心跳續租 bridge 的鎖，鎖被別的 writer 拿走就停下、不寫 state。

