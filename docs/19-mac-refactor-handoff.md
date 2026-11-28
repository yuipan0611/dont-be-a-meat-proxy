# DBMP 重構交接（2026-11-27）

| 來源與基準 | 私人分支的提交 | 用途 |
| --- | --- | --- |
| 公開基準 e344362 上的 Dot patch 8a83398 | 40e6daf | 在 sendItem 的回執邊界檢查型別與欄位，連同測試和 client 安裝包移植。 |
| Dot 的 Python 重建 bundle 88fa49e | e484bac | Node 匯出分類標籤及 providerErrors，Python 離線計算指標。原始 Python 試驗 d3d9439 僅有歷史紀錄。 |
| 本機封裝修正 | 1111671 | Discord bot 的 Docker 映像加入 Mail client 所需的合約模組。這是 Mail 審查前的重構基準。 |
| Dot 聊天內 066f49c、d99fc90 的變更紀錄 | d8bde53 | 重建控制訊息的回執檢查、錯誤注入與原生驗收。使用合成值替代紀錄中遮蔽的測試字串。原 Git 物件未取得。 |
| 本機新增驗收 | 84567f1 | 原生 Mail 上，核對收件 agent 另行發送的完成回報、作者、訊息 ID 和原交接的 thread。 |

Mail 審查已通過，codex/dbmp-refactor-recovery 已快轉合併至 f265fbd。以 `git diff 1111671..f265fbd -- client` 查看當次審查的差異。交付包附帶的歷史實驗數據記錄於 docs/15–18。

## 本機複驗

前提為 Node、npm、Python 3，以及已安裝的 mcp-agent-mail 0.3.40。將 MAIL_BIN 設定為該執行檔的絕對路徑。原生套件會啟動 loopback Mail，建立獨立暫存資料庫。

```bash
set -eo pipefail
test -x "${MAIL_BIN:?請指定原生 Mail 執行檔}"
npm ci --prefix client --ignore-scripts
npm ci --prefix web --ignore-scripts
npm ci --prefix bot --ignore-scripts
npm run check:contracts --prefix client
node --test client/test/*.test.mjs web/test/*.test.mjs ops/eval/test/*.test.mjs ops/lifecycle/test/*.test.mjs
npm test --prefix bot
python3 -B -m unittest discover -s ops/eval/python -v
python3 -B -m unittest discover -s experiments/handoff -v
python3 -B ops/release/test/install_test.py -v
EVAL_PROVIDER=fake node ops/eval/eval-classify.mjs --metrics-input | python3 -B ops/eval/python/metrics.py
```

30 筆離線樣本的回放結果與 Node JSON 報告逐欄相符。Python 測試另比較 260 組輸入，並驗證模型出錯、fallback 剛好命中標籤時，兩端均保留錯誤數並退出 1。原有 Markdown 報告由 Node 產生。

排隊回應及錯誤 thread 以 mock 注入。實際送出、同 key 重送、presented 控制與 agent 回報以 Mac 上的原生 Mail 測試。在 Chrome 的合成資料情境中，原交接維持「尚未標註工作階段」，工作台自動更新後，收件 agent 自己的回報卡顯示「AI 回報完成」。跨裝置與正式環境仍需另外驗收。

待審分支 client、web、eval、lifecycle 合計 287 項通過，bot 80 項通過，Python 與安裝器合計 8 項通過，均為 0 失敗、0 跳過。原生 Mail 雙向共十次輪詢往返為 23.72–28.54 秒。

## 合併審查與下一階段

審查 `1111671..f265fbd` 時，沿 hook 與 HubClock 的 outbox 核對待送、有效回執和重送。合約編譯檢查通過，針對 Mail 與 lifecycle 重跑 184 項測試，全部通過且無跳過。原生 Mail 驗證了同 key 重送、presented 控制訊息及同串 agent 回報。

下一階段整合工作回報的讀寫規則。client 和工作台共用工作階段清單，舊紀錄的未知階段顯示「尚未標註工作階段」。有效測試文字保有「AI 回報」標示，空白、非文字或命中既有敏感字串規則時顯示「尚無測試結果」。本輪 web 與 client 定向回歸 153 項通過，無跳過。Web 建置與 Chrome 工作詳情驗收通過。

2026-11-28 接續整合元件、檔案路徑與函式識別碼的讀寫規則。工作台逐筆過濾舊紀錄，保留合法項目，並將 Windows 相對路徑轉為 GitHub 連結及架構圖使用的斜線格式。Web 測試 92 項及 client 定向回歸 128 項均通過，無跳過。Web 建置、契約檢查及本機 Chrome 的合成 Mail 工作詳情驗收通過。

同日補上函式來源導覽。總覽的 Mail 詳情與白板的「交接與紀錄」都能開啟回報中已對應的唯讀函式快照，沿用原始碼 API 的成員與組別檢查。本機 Chrome 驗證兩個入口、重新載入及返回交接詳情。Web 測試 92 項與建置通過。

2026-11-29 補上工作回報的元件未對應狀態。工作卡片顯示未對應數量，兩個交接詳情入口顯示相關元件 ID，已對應的元件仍可在白板定位。Web 測試 93 項、建置及本機 Chrome 的合成回報驗收通過。
