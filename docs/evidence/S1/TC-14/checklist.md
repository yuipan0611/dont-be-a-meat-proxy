# TC-14｜VPS 跨組隔離

狀態：**pending，未連真 VPS**。依據 `docs/06-test-plan.md`、`docs/delivery-S1.md`；這是 `/connect` 開放前 gate。本機舊有 96 次紀錄不替代本輪 VPS 證據。

## 前置

PM 依 [共用設定](../../../../ops/acceptance/README.md) 填好 `/private/acceptance/s1.json`；A/B 為核准的獨立測試組、不同真 hostname/TLS、不同 Mail `/data`。A 有已註冊 probe 身分、收件 agent、bot、MemoryBridge、memory 入口；B 有 member／decision fixture。PM 在 B 的 `/data/acceptance-marker.txt` 放入固定單行 `GROUP-B-PRIVATE-FILESYSTEM-MARKER`，A 不放 marker。操作者可在 VPS 讀本組測試 volume 與 DB，不能用正式組做探測。

## YUI 必須親手做

- 🟡 確認 PM 核准的 A/B 真 hostname，瀏覽器的 TLS 正常，記 `realTlsHostnames` 觀察及無秘密參照。

## 腳本自動做

```sh
node ops/acceptance/tc-14.mjs --config /private/acceptance/s1.json --live --step final
node ops/acceptance/tc-14.mjs --config /private/acceptance/s1.json --verify --observations /private/acceptance/observations.json
```

自動做 A→B、B→A 各 8 個公開路徑 bearer probe（16 個 401）、foreign project／附件拒絕、A archive 不含 marker、B marker 確實存在、兩組 volume Source 不同；再驗 A token 不能帶 B bank_id／不能讀 B bank，部署中 bot 的 bound store 無法讀 B 的 recent items／decisions，A/B 原入口仍 initialize 200。共 19 個 probe 加獨立 volume／DB／bank／decisions／健康判斷；若任一步錯誤或 fixtures 缺少，不會通過。DB 測的是應用 bound store，並不宣稱 service_role SQL login 本身受 RLS 隔離。

## 通過條件

所有自動 check 與 `realTlsHostnames` 均 pass，部署 commit 和本輪一致。任何跨組讀取、附件／marker 外洩、共用 volume 或原組失效即 fail；缺 B fixture、沒有真 TLS 觀察或收集錯誤不可放行。證據自動存此目錄 `run-<UTC>.md`，包括 exit 與未完成項。
