# nekonode For Agents

nekonode 架構白板提供專案總覽、服務、模組、函式和流程教學。架構依建置時的來源快照產生。流程步驟描述設計中的順序與責任，服務部署及即時狀態需以各自的實測證據核對。

## 瀏覽器 agent

開啟[架構白板](/architecture)，以已綁定的 Discord、GitHub 或 Google 帳號登入。支援 WebMCP 的瀏覽器會在白板分頁發現以下工具。WebMCP 需要具備相應瀏覽器能力與 tool client。一般瀏覽器仍可透過目錄、搜尋或深連結開啟架構頁。

| 工具 | 輸入 | 結果 |
| --- | --- | --- |
| `search_architecture` | `query` 字串，選填 `limit` 整數（1–12，預設 6） | 具頁面 ID、摘要和白板連結的結果 |
| `get_architecture_page` | 選填 `page_id`，省略時讀目前白板頁面 | 頁面說明、麵包屑、相關零件、快照與來源；流程頁附步驟 |
| `open_architecture_page` | `page_id` | 在目前分頁開啟白板並回傳深連結 |

工具回應為 JSON，格式為 `{ok: true, data}` 或 `{ok: false, error: {code, message}}`。架構工具輸出範圍為頁面摘要、流程步驟與來源位置中繼資料，操作範圍為目前分頁的白板導覽。

範例提示：「請查 Mac 的交接怎麼到 Windows，說明在哪裡保存、Windows 怎麼取得，並打開流程白板。」也可直接[開啟流程](/architecture#page=flow%3Ahandoff)。

## Coding agent

先讀這份接入文件，使用 [llms.txt](/llms.txt) 找入口。有支援 WebMCP 的瀏覽器環境時，可請使用者開啟白板後使用上列工具。只有終端或文件讀取能力時，請把使用者導向對應的白板連結，專案架構細節由登入後的工作台提供。
