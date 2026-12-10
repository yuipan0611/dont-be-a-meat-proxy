#!/bin/sh
# 把需要「電腦操作」（點畫面、桌面 App、RustDesk、需要登入的網頁）的工作派給 Codex。
# 原因：Orca 裡的 Claude Code 是終端機版，沒有 Computer use；Codex 有。
# 用法：sh ops/agents/delegate-gui.sh "要 Codex 在畫面上做的事（越具體越好）"
# 結果：Codex 完成後用 worker_done 回報，PM 由 Orca 通知收到。
set -eu
task=${1:-}
[ -n "$task" ] || { echo '用法：sh ops/agents/delegate-gui.sh "要做的事"'; exit 2; }
repo=$(cd "$(dirname "$0")/../.." && pwd)
wt="$(cd "$(dirname "$repo")/.." && pwd)/workspaces/$(basename "$repo")/codex-gui"
spec=$(mktemp "${TMPDIR:-/tmp}/gui-task.XXXXXX")
trap 'rm -f "$spec"' 0
cat > "$spec" <<SPEC
# GUI 任務（由 PM 透過 ops/agents/delegate-gui.sh 派出）

請用 Computer Use 完成以下事情：

$task

## 安全規則（一定要遵守）
- 遇到 CAPTCHA、「你是人類嗎」、登入、密碼、兩步驟驗證、Email／手機驗證碼、UAC 或系統權限視窗：立刻停下，用 ask 告訴 PM 卡在哪一步，等 YUI 自己處理。不要自己完成。
- 不讀取、不複製、不貼出、不輸入任何 token、密碼、API key、client secret、驗證碼。需要時請 YUI 親手輸入。
- 只操作任務指定的 App／網站／視窗；不改系統設定、不刪檔、不碰其他伺服器或帳號。
- 不付款、不購買、不送出對外訊息或公開內容，除非任務原文明確要求且 YUI 已同意。
- 畫面跟描述不一樣：先截圖並用 ask 問 PM，不要猜。
- 不 push、不碰 VPS、不改 repo 檔案（這是畫面操作任務）。

## 完成時
用 worker_done 回報：每一步 成功／失敗／跳過，附截圖或畫面文字摘要（遮掉任何秘密）。
SPEC
if [ -d "$wt" ]; then sel="path:$wt"; name=""; else sel="new-top-level"; name="--name codex-gui"; fi
cd "$repo"
# shellcheck disable=SC2086
orca orchestration worker-start --spec-file "$spec" --worktree "$sel" $name --base-branch master --agent codex --keep-open --task-title "GUI：$(printf '%s' "$task" | head -c 40)" --json
