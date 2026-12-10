# L09：#89 未進記憶的診斷與處置方案

2026-11-18，約 02:28–02:34 UTC。根因是 Mac 安裝的舊 `client/hub-hook.mjs` 忽略 `memory_agent`，寄出 #89 時沒有 CC NavyOrchid。bridge 正在讀取正確身份與 project 的空 inbox，沒有漏過 #89。

本次只讀正式環境。沒有開啟 Mail SQLite、寫入 Mail/Hindsight、回填、更新已安裝 client、修改正式設定、停啟容器、reload Caddy 或操作 office。讀取認證檔的程式只在原容器內使用其值，輸出不含憑證與訊息原文。PM 回報部署來源為 `7216fee`；VPS 是交付目錄，沒有 `.git`，本次以元件 SHA256 核對來源。

## 根因證據

Mail MCP 的 `resources/read` 與 `fetch_inbox_events` 回覆如下。所有查詢都透過既有 bridge 的內部認證與 validator，沒有直讀資料庫。

```json
{"id":89,"from":"BlueLake","to":["RedStone"],"cc":[],"topic":"handoff","envelope_kind":"handoff","created_ts":"2026-11-18T02:25:45.165267Z"}
{"inbox":"NavyOrchid","event_count":0,"next_cursor":0,"tail_cursor":0,"has_more":false}
{"inbox":"RedStone","event_count":31,"contains_message_89":true,"message_89_cursor":119,"tail_cursor":119}
{"bridge_state":{"cursor":0,"byStatus":{},"processed_count":0}}
{"hindsight_document_id":"mail-89","exists":false}
```

bridge 的有效設定與身份正確：

| 項目 | 讀取結果 |
|---|---|
| agent | NavyOrchid |
| project | `/data/projects/group-a` |
| Mail URL | `http://validator:8766/mcp/` |
| Hindsight bank | group-a |
| 容器 user | 10001:10001 |
| state mount | `/var/lib/neighbor-hub/memory-bridge` 至 `/data` |
| identity mount | `private/memorybridge.sender.json`，唯讀 |
| 啟動時間／restart count | `2026-11-18T01:30:57.279101891Z`／0 |

02:23 至 02:28 的 bridge log 每 15 秒只有 `tick queued=0 indexed=0`。這與 NavyOrchid inbox 的 tail=0 相符。`fetch_inbox_events` 沒有回未授權或錯誤，並且同一內部 client 可以讀到 RedStone 的 #89。bridge 自己傳入的 `agent_name` 仍是 NavyOrchid，並非 RedStone。

validator 的部署來源 hash 等同 repo。`validator.go` 檢查 group、長度與密鑰後，使用原始 request bytes 交給 reverse proxy，沒有修改 `cc` 的路徑。舊 client 的本機重現已在送往網路前得到空 CC，足以解釋正式保存的結果；不需要為此更改 validator。

## Mac 設定正確，但安裝程式過舊

`~/hub-mac/hub-client.json` 已有 `memory_agent=NavyOrchid`，project、BlueLake、RedStone 與 SandyThrush 也正確。用合成認證參數呼叫兩版 `loadConfig`，不讀本機 sender-token、不發網路請求，得到：

```json
{"source":"installed","agent":"BlueLake","memoryAgent":null,"rosterHasNavyOrchid":false}
{"source":"repo","agent":"BlueLake","memoryAgent":"NavyOrchid","rosterHasNavyOrchid":true}
```

| 檔案 | Mac 安裝中 SHA256 | VPS 與 repo SHA256 |
|---|---|---|
| `client/hub-hook.mjs` | `54d5d83efe89c83d212fad071e378b9234c77d3de2f0a2b5870c75fa05419fa6` | `4a8bd1bc4ce77fd28dc62c66f561ec2805470fca2b486b6cd1a35485488da654` |
| `client/mail-client.mjs` | `4faf4ce9a7c8b1f68d9492b7c630ca4f263ca805d8be15e493f50b137be9b842` | `562cfcf69d8a3c6b16929c0d960781d7235e2b5f9f552f6c8d18632b03413526` |
| `ops/lifecycle/protocol.mjs` | `28e3e2ebb3ff5274fe13cfc6b82c13d4734580e2bf922f4d9be9c34146948fdc` | 同左 |

自動讀取 `memory_agent` 並 CC 的功能已在 `ee367cc` 加入 repo。安裝中的 hook 沒有這兩段程式。舊 mail-client 本身支援顯式 `cc`，但 hook 沒有建立這個值；把新欄位加進 JSON 不會替舊程式增加功能。

以相同合成設定、handoff 及 fake Mail client 執行兩版 `runHook('send')`：

```text
Mac installed: to=[RedStone], cc=[]
assert configured bridge must receive a CC: FAIL, exit 1
repo current: to=[RedStone], cc=[NavyOrchid]
same assertion: PASS, exit 0
```

目前 repo 的邏輯不需重複修正。本 commit 補的是 client 設定範本與部署文件，要求先同步 runtime 再合併設定。相關既有回歸測試：

```sh
node --test client/test/mail-client.test.mjs client/test/hub-hook.test.mjs ops/memory-bridge/test/*.test.mjs
```

結果為 **121 PASS、0 FAIL、0 SKIP**。包含 handoff、decision、checkpoint 自動 CC、未設定時維持舊行為，以及舊訊息未 CC 時可按 Mail ID 補索引。A/B 測試只使用臨時目錄與合成資料，沒有向正式 Mail 寄信。

## 給 PM 與 YUI 的 client 更新步驟

PM 核准更新已安裝 client 後，再執行以下步驟。本次沒有更新 Mac 或 Windows。

1. 在兩台電腦核對 Claude 使用的專案根目錄與 `CLAUDE_PROJECT_DIR`。Mac 本次是 `~/hub-mac`。Windows 使用 YUI 原本啟動 Claude 的專案根目錄。
2. 備份並核對三份 runtime 檔案差異。同步同一份已部署來源的 `client/hub-hook.mjs`、`client/mail-client.mjs`、`ops/lifecycle/protocol.mjs`，使用上表 hash 驗證。保留原有 `hub-client.json`、`.claude/settings.json`、憑證、dataDir 和 outbox。不要以範本覆蓋既有設定。
3. Windows 的 `hub-client.json` 新增或更新以下欄位，保留其他欄位及 JSON 逗號格式：

   ```json
   "memory_agent": "NavyOrchid"
   ```

   group-a 的既有對照應為 `agents.win32=RedStone`、`agents.darwin=BlueLake`、`project_key=/data/projects/group-a`、`clock_agent=SandyThrush`。NavyOrchid 不必加入 `peers`，新版 loader 會把它加入 roster。若該 shell 設了 `HUB_MEMORY_AGENT`，它會優先於 JSON，必須同樣指向 NavyOrchid。
4. Mac 已有正確 JSON，只需完成 runtime 更新與核對。Windows 同樣需要更新 runtime，只加 JSON 不足以驗收。
5. PM 核准後，從新版 client 發一則新合成交接。先確認 Mail 保存的 `cc` 有 NavyOrchid，再確認其 inbox 有該 ID、bridge 有 queued/indexed、Hindsight `mail-<ID>` 的原文 hash 相符，最後才驗 Discord `/status`。保留階段證據，不以「已保存」推定已索引。

可在 Windows 的專案根目錄用 PowerShell 核對公開程式 hash：

```powershell
Get-FileHash .\client\hub-hook.mjs -Algorithm SHA256
Get-FileHash .\client\mail-client.mjs -Algorithm SHA256
Get-FileHash .\ops\lifecycle\protocol.mjs -Algorithm SHA256
(Get-Content .\hub-client.json -Raw | ConvertFrom-Json).memory_agent
```

這項 client 更新不需要重建 Mail/HubClock 或 reload Caddy。既有待送 outbox 也不會因更新而自動補上 CC；保留其 idempotency key，不改舊待送內容或重送 #89 來製造第二則訊息。

## 舊交接是否回填

恢復往後的自動索引不需要先回填。若要讓 Discord 查到 #89 與 MVP 歷史，則需要另做經核准的回填。建議先用 #89 驗一筆，再選擇仍有用的舊交接，分小批處理。

本次唯讀 `fetch_topic(handoff, limit=100, include_bodies=false)` 回傳 13 個候選 ID：`89,40,39,37,35,27,26,25,24,23,3,2,1`。這只是 topic 清單，沒有逐筆驗 envelope，也不代表十三筆都應匯入。PM 應確認每筆屬於 group-a、是有效 v1 handoff、內容允許送往目前的 Groq/Hindsight，並排除已過時的操作指令與敏感資料。這次不建議加 `--force`。

核准後的操作方案如下，僅列供審閱，尚未執行：

1. 先確認可用的 Hindsight 備份。暫停 **memory-bridge 一個容器**，備份其 JSON 狀態，保留 owner/mode。不要停止 Mail、HubClock、PG，不要刪 lock 或改 cursor。
2. 使用 L09 的原 Compose project、完整 files/env 與相同 UID，執行一次 `run --rm --no-deps memory-bridge node /app/ops/memory-bridge/main.mjs reindex 89`。不要直接使用 `docker exec` 啟動第二個 writer；服務運行時 reindex 會因租約鎖 standby，exit 3。
3. 用 `start memory-bridge` 啟動同一個現有容器，讓唯一 writer 處理 pending。先驗證 `mail-89` 的原文 hash 與 indexed，再核准其餘候選。每批都重複暫停 bridge、逐筆 `reindex`、啟動原容器的程序。不要 blanket compose up 或重建其他服務。
4. 若結果為 pending/unknown，依現有重試狀態處理，不把失敗當成空歷史，也不要反覆強制 retain。

舊訊息原先沒有 CC 記憶服務，回填前需另行核准其 text 與 metadata summary 的模型外送。回填的風險還包括 Groq 請求量、舊指令被萃取成當前事實，以及重新 retain 同一 document ID 會重新產生 facts。一次 retain 可能觸發多次模型呼叫。相同 `mail-<ID>` 可避免新增第二份 document，但不等於沒有額外模型呼叫。bridge 暫停期間，新 CC 仍留在 Mail，之後再讀；暫停會延後記憶查詢更新。回復只針對 bridge/Hindsight 的受控備份，不回放 Mail、token DB 或 Caddy 狀態。

本次沒有執行任何正式回填、restart、設定變更或新合成 Mail。
