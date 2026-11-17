# Hub 系統圖譜

<!-- impeccable:product-schema 1 -->

## Platform
web；桌面與手機瀏覽器。

## Users
YUI 與程式新手團隊。任務原話要求「很視覺化的 UI，能看清楚每個零部件到底在做什麼、要怎麼串接」，由全貌進入細部。

## Product Purpose
將此 repo 的工作站、VPS 服務、內部串接、模組與函式視覺化；每個零件解釋白話用途、需要原因、輸入輸出、連接對象與故障影響，能播放教學流程並回指原始碼。

## Workflows
由 L0 人與外部服務 → L1 VPS 零件 → L2 通訊契約 → L3 來源模組 → L4 函式原始碼。搜尋可直接找到特定零件。工作回報與交接保留唯讀查詢。

## Constraints
沿用 Discord OAuth、組別隔離與白名單程式碼 API；不提供任意檔案讀取或動作執行。來源快照不能宣稱已部署，教學動畫不代表真實流量；本機工作資料須標示合成。YUI 指定乾淨、有層次、卡片式介面，能參考的就重用。

## Success and Open Acceptance
五層都有真實 repo 內容與來源行號，桌面手機能讀取；web/client 測試通過。真 Discord callback、VPS/TLS 與新手實際理解度由 PM/YUI 後續驗收。

## YUI Confirmed v4 Requirement

YUI 已明確要求：「設計成無限白板那種 Notion 形式：可以點擊進去，旁邊當然還有目錄頁」。v4 因此採可搜尋、展開／收合的側邊頁面樹，搭配可平移、縮放、框選與拖動卡片的無限白板；服務 → 模組 → 函式白板 → 受保護原始碼頁逐頁深入，保留麵包屑返回。這項明確需求是目前互動方向的依據，取代先前固定五層 rail 與單頁 SVG 圖的呈現方式。

頁面導覽可由 URL 返回；每頁卡片位置與 viewport 只保存在本次瀏覽器執行期間，重新整理會重設。手機先呈現可讀的第一卡片，再平移探索，目錄與說明使用可收合覆蓋層。既有來源 API、唯讀與權限限制持續適用；實作紀錄與真實使用者／部署驗收仍須分開。

## YUI Confirmed v5 Style Commitment

YUI 選擇 Terax 與 InsForge 作為 v5 視覺參考。保留 v4 的頁面目錄、無限白板及逐頁深入，將視覺更新為黑藍技術工作台：`#080c12` 畫布、`#0e141d` 面板、`#141d29` hover 層，搭配 `#edf4f8` 主文字、`#a4b3c3` 次要文字、取自實際 InsForge 的 `#6ee7b7` 薄荷綠重點，以及 `#8bbdff` 藍色來源／焦點提示。Inter 與 Geist Mono 保留參考中的技術語氣；Latin 字型自行託管，繁中使用系統 fallback。

v5 加入 Cmd+K／Ctrl+K 搜尋跳頁、卡片／目錄／相關連線同步提示、沿線教學訊號與換頁縮放，並即時尊重 reduced-motion。視覺參考不授權照搬品牌或行銷畫面，也不改變既有唯讀、安全與位置保存範圍；實際設計規格見 [DESIGN.md](DESIGN.md)，參考來源見 [研究紀錄](../docs/ui/reference/research-notes.md)。本段記錄明確風格方向，不表示額外視覺稿、正式部署或使用者驗收已通過。
