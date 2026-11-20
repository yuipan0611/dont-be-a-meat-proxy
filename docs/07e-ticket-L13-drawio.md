# L-13 工作票：把 draw.io（diagrams.net）編輯器內建進架構白板

- 負責：PM-Emily｜提出：YUI（2026-11-20）｜狀態：✅ 程式完成（YUI 指定改由 PM-Emily 親自實作，Codex 派工已停止），本機測試全過；✅ 2026-11-20 已部署（與 L-14 一起）。說明與後續建議見 [docs/15-drawio-whiteboard.md](15-drawio-whiteboard.md)

## 背景
- YUI 想把 https://app.diagrams.net/ 的功能內建進 nekonode 架構白板。不是每次都要打開，需要時才用，放在合適的位置。
- 現況（L-12）：架構白板已經有「設計草稿」功能，可以加元件、接線、存在瀏覽器的 IndexedDB，也能匯出 `.drawio` 檔。不過要真正用 draw.io 編輯，還得自己另外開 diagrams.net 網站，再「從裝置開啟」這個檔案。
- draw.io 是開源的（jgraph/drawio，Apache-2.0），官方有「嵌入模式」（embed mode），網頁可以透過 postMessage 跟它交換圖檔 XML。

## 設計決定（PM 已選預設，YUI 有意見可改）
1. **自架，不連外部網站。** 把 draw.io 的 webapp 靜態檔（Apache-2.0，固定版本、記下 sha256）放在我們自己的網站 `/drawio/` 底下，用嵌入模式載入。不用 `embed.diagrams.net`，原因有兩個：
   - 隱私權政策寫了不分享資料給第三方。
   - 學校網路或 CSP 有可能擋掉外部網站。
   - 照授權規定附上 LICENSE 和 NOTICE。
2. **用到才載入。** draw.io 檔案很大（數 MB），只在使用者點下按鈕時才載入 iframe。白板平常的載入速度不能受影響。
3. **放的位置：「設計草稿」的工具列上，加一顆「用 draw.io 編輯」按鈕。** 按下去後：
   - 以全螢幕的面板（modal）開啟 draw.io，把目前的草稿或架構圖轉成 draw.io XML 帶進去。
   - 在 draw.io 按儲存後，XML 傳回來，轉回草稿並存進 IndexedDB。轉不回去的部分（例如 draw.io 特有的樣式）保留在原始 XML 裡，下次打開時可以完整還原。
   - 關閉面板就回到白板，白板狀態不變。
   - 另外在「架構白板」頁面的頁首放一個「空白 draw.io 畫布」入口，給想從零開始畫的人用。存檔方式同上，依組別、成員、專案分開存。
4. **儲存先只放在瀏覽器（IndexedDB）**，延續 L-12 的設計草稿做法，不寫到伺服器。匯出和匯入 `.drawio` 照舊可以用。要不要存到伺服器、讓組員共享，之後另外決定（因為牽涉權限和各組隔離）。
5. **安全**：
   - iframe 只接受我們自己 `/drawio/` 來源的 postMessage，並檢查 origin。
   - draw.io 的外掛、雲端儲存（Google Drive、OneDrive、GitHub）、自動更新、遙測一律關閉，要靠嵌入模式的參數和設定（例如 `embed=1&proto=json&spin=1&ui=dark&noSaveBtn=0&saveAndExit=1`，以及關掉 plugins、`offline=1`）。
   - CSP 要讓 iframe 能載入 `/drawio/`，其他規則不能放寬。

## 驗證（TDD＋實測）
- 單元測試：
  - 草稿 ↔ draw.io XML 的轉換能來回轉換，元件、連線、分區、名稱、標籤都不遺失。
  - 轉不回去的部分會保留在原始 XML。
  - postMessage 的 origin 檢查要能擋掉其他來源。
- 用 Playwright 跑完整流程：登入 → 架構白板 → 設計草稿 → 用 draw.io 編輯 → 在 draw.io 加一個圖形 → 儲存 → 回到白板看到這個新元件 → 重新整理後還在。
- 確認白板首次載入時沒有下載 draw.io 的檔案（看網路請求）。
- 附電腦版和手機版截圖，存成 `docs/ui/l13-*.png`。手機版至少要能開啟、能關閉。
- 授權：LICENSE 和 NOTICE 要附在網站上，`/board-licenses.txt` 要加上 draw.io。
- 文件：更新 `web/README.md`、`web/DESIGN.md`。另外新增 `docs/ops/runbook-L13-drawio.md`，寫部署步驟（Caddy 要不要加 `/drawio/*` 路徑、靜態檔放哪裡）和升級 draw.io 版本的步驟。

## 限制
- 不碰 VPS、不 push、不放任何秘密，部署由 PM 經 YUI 同意後執行。
- 不改 draw.io 原始碼本身，只用設定和參數控制。這樣以後才能直接升級版本。

## 實作與原規格的差異（PM 實作時決定）
- 參數不用 `offline=1`：實測會讓 draw.io 藏起「儲存並退出」按鈕；改用 `stealth=1`，同樣不連任何外部網站（端對端測試確認外部請求 0 次）。佈景用 `ui=kennedy&dark=1`。
- 「空白 draw.io 畫布」入口還沒做，列為後續建議（docs/15 §8 第 3 點）。
- 順手修好 L-12 的手機版問題：設計草稿頂列在手機上換行時，第二行按鈕被工具列蓋住。
- 授權：draw.io 不在白板打包的套件內，所以沒有加進 `/board-licenses.txt`；改為隨靜態檔提供 Apache-2.0 全文於 `/drawio/LICENSE.txt`（來源 `web/public/vendor/drawio-LICENSE.txt`）。
