# spikes/h04a — `asyncRewake` 喚醒 spike（H-04a）

報告：[`docs/research/F-09-asyncrewake-spike.md`](../../docs/research/F-09-asyncrewake-spike.md)。這裡只放重跑用的最小設定與腳本；**不接 Hub**，假事件＝在 `sandbox/state/inbox/` 放一個 `<id>.evt` 檔。

| 檔案 | 作用 |
|---|---|
| `watch.ts` | 被 Claude Code 當 `asyncRewake` hook 啟動；看到 inbox 有事件就搬到 `staged/`、stderr 印 `HUB-EVENT ids=…`、exit 2 喚醒。單一 watcher 鎖、55 分鐘自我到期（exit 2 提醒重掛）、父程序死掉就安靜退出且不吃掉事件 |
| `log-hook.ts` | 同步 hook，把 SessionStart／UserPromptSubmit／PreToolUse／PostToolUse／Stop／SessionEnd 的時間寫進 `events.log` |
| `trigger.ts` | 產生假事件：`node trigger.ts <id> [stdout-only]` |
| `long-task.ts` | 情境 (c) 用的 45 秒前景工具（Claude Code 會拒絕前景 `sleep 45`，改丟背景） |
| `sandbox/.claude/settings.json` | **只作用在 `sandbox/` 這個專案**的 hook 設定（測試 session 的 cwd） |
| `sandbox-timeout/.claude/settings.json` | 同上，但 watcher 的 hook `timeout` 改 15 秒，用來看逾時行為 |
| `driver.py` | 在 pseudo-terminal 跑**互動式** `claude`（等同 YUI 開一個 session），依情境打字、放事件、關 session（僅 macOS） |
| `analyze.ts` | 從 `events.log`＋transcript 算出延遲表（Mac／Windows 都能跑） |
| `test/watch.test.ts` | watcher 的行為測試：`node --test spikes/h04a/test/watch.test.ts` |
| `results/` | 2026-11-17 Mac 實測的原始事件（已移除 session/transcript 欄位）與延遲表 |

## 重跑（macOS）

腳本是 TypeScript（`.ts`），由 Node 直接執行，需要 Node 22.18 以上。

```sh
cd spikes/h04a
node --test test/watch.test.ts          # 預期 9 pass, 0 fail
python3 driver.py idle 3                  # 也可：answering 3｜tool 3｜multi 3｜stdout 2｜expiry 2｜close-exit｜close-term｜close-kill｜orphan 1
H04A_SANDBOX=sandbox-timeout python3 driver.py hooktimeout 1
node analyze.ts                          # 印延遲表
```

driver 會把子 session 的 `ORCA_*`、`CLAUDE_CODE_*`、`CLAUDECODE` 環境變數拿掉（避免跟 Orca 回報）；`CLAUDE_CONFIG_DIR` 保留（登入用）。遇到「Allow external CLAUDE.md file imports?」會選預設的 **No**。

## 移除（測完怎麼清乾淨）

本 spike **沒有改任何使用者層或全域設定**；hook 只寫在 `spikes/h04a/sandbox*/.claude/settings.json`，只有 cwd 在那兩個資料夾的 session 會載入。

```sh
# 1. 確認沒有殘留 watcher（預期無輸出）
pgrep -fl watch.ts
# 2. 刪除測試狀態（已在 .gitignore）
rm -rf spikes/h04a/sandbox/state
# 3. 測試 session 的 transcript（在目前 Claude profile 的 projects 目錄下，兩個資料夾）
ls "$CLAUDE_CONFIG_DIR/projects" | grep spikes-h04a
#   確認後刪除：rm -rf "$CLAUDE_CONFIG_DIR/projects/"*spikes-h04a-sandbox*
# 4. 不要了就整個移除 spike：git rm -r spikes/h04a
```

`history.jsonl`（Claude 的輸入歷史）會留有 driver 打的測試字句（如 `Reply with exactly: ready`），無害，不需處理。
