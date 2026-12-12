# H-04 真 session 本機驗證：blocked，driver 修正已交付

日期：2026-11-17（Asia/Taipei）。分支：`yuipan0611/codex-senior-swe`，先同步 master `bc153d4`。PM 已確認本輪以 driver 修正／單元測試交付結案；真 session 驗收等 YUI 修復 CLI 並提供隔離登入方式後續開。

**TC-02、TC-06、權限提示等待三項皆未通過，沒有可用的問答延遲樣本或模型回覆。** 本輪沒有把先前子程序模擬數據當成真 session 數據。

## 實際執行與原始時間

本機沿用 F-01b 的真 Mail binary，建立 `.local/h04-real-20261117a/`（gitignored）。兩個 sandbox 是 `proj-mac`（BlueLake）、`proj-win`（RedStone），皆有 `.mcp.json`、`hub-client.json`、範本 `.claude/settings.json`，MCP 指向本次 loopback Hub，bearer 只引用 `${HUB_TOKEN}`。Mail 成功註冊，HubClock 的實際 canonical name 為 `DustyGlen`，`hub.json` 權限 600。

以下為執行過的命令；Hub 長跑命令使用獨立終端，其餘命令在另一終端執行。續跑仍須先滿足文末的 CLI／登入條件。

```sh
H04_STATE_DIR="$PWD/.local/h04-real-20261117a" \
  MAIL_BIN="$PWD/spikes/f01b/target/release/mcp-agent-mail" \
  node spikes/h04/hub-up.mts
H04_STATE_DIR="$PWD/.local/h04-real-20261117a" python3 spikes/h04/e2e.py setup
H04_STATE_DIR="$PWD/.local/h04-real-20261117a" python3 -u spikes/h04/e2e.py tc02
```

也曾用 Python 匯入 driver，單獨執行 `Session('mac')` 檢查啟動提示；均未取得本次 SessionStart。以下為保留下來的原始時間，**不是送信／收信／答案延遲**：

| 來源 | 原始值 | Asia/Taipei | 觀察 |
|---|---|---|---|
| `e2e-runs.jsonl` 的 tc02-begin | epoch ms `1794867487250` | 06:18:07.250 | 開始 TC-02，尚未送出交接 |
| `tc02.stdout` 最後寫入 mtime | UTC `2026-11-16T22:19:07.873505Z` | 06:19:07.873505 | SessionStart 等待 60 秒後報錯 |
| `probe.stdout` 最後寫入 mtime | UTC `2026-11-16T22:20:35.532016Z` | 06:20:35.532016 | startup probe，沒有模型回覆 |
| `probe2.stdout` 最後寫入 mtime | UTC `2026-11-16T22:20:57.091277Z` | 06:20:57.091277 | 本次 probe 被中斷清理 |
| `probe3.stdout` 最後寫入 mtime | UTC `2026-11-16T22:20:56.769735Z` | 06:20:56.769735 | 下一次啟動找不到 claude |

mtime 是檔案最後寫入時間，不是精確事件時間；兩個最後 probe 可能交錯，不據此計算網路延遲。沒有 `data-BlueLake/hook.log`，未產生本次 `start` 證據。

## 實際 UI 截錄與阻擋

以下為去除控制碼、路徑及私密值的 UI 片段；**不是 Claude 模型對話**：

```text
Permission Required: Accessing workspace:
<本次 proj-mac sandbox>
y. Yes, I trust this folder
n. No, exit
Enter y/n:
Please answer y or n.
```

CLI 的 `--ax-screen-reader` 模式要求輸入字母，原本的 ArrowDown＋Enter 並沒有接受信任。改為明確送 `y` 後，實際進到下一個提示：

```text
New MCP server found in this project: hub
1. Use this MCP server
2. Use this and all future MCP servers in this project
3. Continue without using this MCP server
```

driver 選 **1**，只核准本 sandbox 的 Hub；接著看到 external CLAUDE.md imports 提示。driver 現已改用 `n` 拒絕外部 imports，這個修正尚未完成實際啟動重驗，因為下一次呼叫已無法執行 CLI。

原始錯誤：

```text
RuntimeError: [mac] SessionStart not observed within 60 seconds; trust/auth may be blocked; see private tty log
FileNotFoundError: [Errno 2] No such file or directory: 'claude'
```

在失敗時檢查得到 `shutil.which('claude') = None`；先前可用的 `/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe` 變為 mode `0644`、不可執行，`/opt/homebrew/bin/claude` 不存在。PM 隨後回覆確認該 binary 為約 06:20 產生的 500-byte 佔位檔，疑似全域 npm 更新中斷；這項判讀來自 PM，worker 沒有修復安裝或 chmod。

隔離 profile 的 `claude auth status --json` 亦曾回 `loggedIn: false`／exit 1；原 Orca profile 的唯讀 auth metadata 為 true。一般 profile 可複製的舊憑證已過期，沒有可用的隔離登入完成證據。登入方式待 YUI 提供，**不需把任何 token 貼給 worker**。

## driver 修正與本機驗證

- `hub-up.mjs` 不再註冊 clock placeholder；不帶 name 註冊，取得真 canonical name，寫入 600 的本機狀態，setup 再填入 sandbox 設定。
- 啟動使用單調時鐘的 60 秒 deadline；唯有看到本次 `ev: start` 才印 session up。逾時／退出會報錯並終止自己的 child；啟動失敗亦關閉 PTY descriptors。
- `H04_STATE_DIR` 允許隔離狀態；Claude 固定使用該目錄內的 `claude-profile`，移除 Orca 注入 hooks／plugins 的環境。未改 Orca profile、全域設定或 permission mode；沒有使用 bypass permissions。
- 加 `.mcp.json`，並沿用專案 hook 範本；TC-02 的關閉後等待改成 **65 秒**。這是 driver 設定，尚無真 session 通過證據。
- 信任只在 sandbox UI 選 Yes，MCP 僅選當次 server，external imports 選 No。另發現 Claude 曾把 isolated profile 的 project trust key 正規化到上層 Git common root：已清掉**本次 isolated profile** 的 trust cache，setup 現會在兩個 sandbox 各自 `git init`，避免後續信任擴及上層 repo。此隔離由 setup 單元測試驗證，尚待真 Claude 重驗；未修改上層 repo 或 Orca profile 的信任設定。
- scenario 結束／例外時清理自己的 session；不按名稱批次終止其他 Claude 或 node 程序。

實際執行：

```sh
python3 -m unittest discover -s spikes/h04 -p test_e2e.py -v
node --check spikes/h04/hub-up.mts
git diff --check
```

單元測試 **Ran 2 tests／OK**，先重現紅燈再修正：setup 使用 canonical clock、MCP 無明文 token、各 sandbox 的 Git root 獨立；缺少 SessionStart 時必須報 timeout 並關閉自己的 child，不能印 session up。[原始測試輸出](evidence/H04-driver-unit.txt)。Node syntax 與 diff check 均 exit 0、無輸出。真 Mail bootstrap 成功僅驗到註冊／設定，沒有把它當成真 session 驗收。

## 清理與待續條件

本次未起 Docker 容器。自己的 session／probe 已終止，`tty-mac.log` 沒有 open owner；本次 Hub PID 已不存在，Hub harness 的 exec session exit 0，經 `hub.stop()` 關閉 Mail。曾複製到 isolated profile 的私密登入檔已刪除；原始 token、TTY 與其他本機狀態不進 Git。

| 項目 | 狀態 | 續跑時必須取得的證據 |
|---|---|---|
| TC-02 | BLOCKED，交接未送出 | A 真 session 留交接並關閉；≥1 分鐘後 B 新 session 只輸入「開始」，第一則模型回覆包含 ID 與摘要 |
| TC-06 | BLOCKED，n=0 | A 問閒置 B、B 自動回答、A 真正收到答案，至少 3 筆原始時間與 ID |
| 權限提示等待 | BLOCKED，未開始 | 有明確 permission prompt 時送信，區分 watcher 偵測、進對話、使用者回答提示前後的時間 |

PM 已要求停止真 session，等 **YUI 修復原有 Claude CLI**，並提供能在 worktree 內 isolated profile 正常登入的方式後再續跑。現有 driver 的問答量測／截錄流程也須在續跑時核對；本輪不宣告其時間資料或真 session 自動化已完整驗證。
