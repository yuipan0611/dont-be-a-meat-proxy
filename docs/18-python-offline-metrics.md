# 重建 Python 離線評測工具

基準為 e344362。原本的 Node CLI 提供 Markdown 或 --json 彙總，直接以 --metrics-input 呼叫舊版時仍輸出 Markdown，Python 讀取 JSON 會失敗。這份變更依原試驗的行為重建，原提交 d3d9439 的內容尚未逐位元比對。

在專案根目錄以 Bash 執行：

```bash
set -o pipefail
EVAL_PROVIDER=fake node ops/eval/eval-classify.mjs --metrics-input | python3 ops/eval/python/metrics.py
node --test ops/eval/test/*.test.mjs
python3 -B -m unittest discover -s ops/eval/python -v
```

Python 讀取標準輸入中的 results 與 providerErrors。每列只需 ground_truth、prediction。通過退出 0，門檻未過或 provider 出錯退出 1，格式錯誤退出 2。錯誤數必填；缺少時無法判定評測是否成功。沿用 JS 空樣本且零錯誤時 passed=true 的公式，判斷涵蓋率請另看 total。

離線分析適合同學用 Python 調整報表；現有 Node 呼叫仍可使用 Markdown 與 --json。Markdown 的偏差案例需要原文及理由，留在 Node 即可。只有當組員有固定使用的分析需求時才值得擴充交換欄位。驗證範圍包含兩個 CLI 串接、260 組逐欄比對及模型呼叫失敗時的退出碼。未驗證真實模型品質或正式環境；fake provider 使用既有樣本標籤。
