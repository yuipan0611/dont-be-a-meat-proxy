---
name: nekonode 架構白板
description: 從 nekonode 導覽進入的石墨色無限白板，沿著頁面目錄讀懂系統零件和來源。
colors:
  canvas: "#17181b"
  surface: "#232428"
  raised: "#2d2e33"
  text: "#eeedf0"
  muted: "#b2b3bc"
  accent: "#6ee7b7"
  source-accent: "#8bbdff"
  border: "#38393f"
  control-border: "#4c4d54"
  card-surface: "#242529"
  card-border: "#585962"
  card-selected: "#302c2b"
  card-highlight: "#f6b68b"
  primary-text: "#062317"
  sidebar: "#202125"
  tree-hover: "#17222f"
  tree-current: "#373433"
  tree-current-text: "#ffe1cc"
  tree-linked: "#373433"
  tree-hovered: "#15283a"
  inspector: "#222327"
  code-background: "#080d14"
  code-text: "#dce8f6"
  code-line-number: "#8ca2b9"
  command-background: "#101925"
  command-active: "#1a3534"
  warning: "#f3c78a"
  error: "#ffb5c5"
  error-background: "#301b23"
typography:
  body:
    fontFamily: 'Inter,-apple-system,BlinkMacSystemFont,"Noto Sans TC",sans-serif'
    fontSize: "14px"
    lineHeight: 1.6
  card-title:
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.32
    letterSpacing: "-.015em"
  technical-label:
    fontFamily: '"Geist Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'
    fontSize: "11px"
    lineHeight: 1.4
  source:
    fontFamily: '"Geist Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'
    fontSize: "13px"
    lineHeight: 1.9
rounded:
  selection: "4px"
  mode-button: "5px"
  field: "6px"
  secondary: "7px"
  control: "8px"
  player: "9px"
  card: "7px"
  dialog: "12px"
  boundary: "9px"
spacing:
  small: "4px"
  compact: "8px"
  control: "12px"
  section: "16px"
  toolbar: "18px"
  panel: "20px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.primary-text}"
    rounded: "{rounded.field}"
    padding: "12px 18px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.secondary}"
    padding: "7px 12px"
  page-card:
    backgroundColor: "{colors.card-surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
    padding: "8px 9px 8px 12px"
  page-card-selected:
    backgroundColor: "{colors.card-selected}"
    rounded: "{rounded.card}"
    padding: "8px 9px 8px 12px"
  page-tree-current:
    backgroundColor: "{colors.tree-current}"
    textColor: "{colors.tree-current-text}"
    rounded: "{rounded.field}"
  inspector:
    backgroundColor: "{colors.inspector}"
    padding: "20px"
  source-reader:
    backgroundColor: "{colors.code-background}"
    textColor: "{colors.code-text}"
    typography: "{typography.source}"
  command-dialog:
    backgroundColor: "{colors.command-background}"
    textColor: "{colors.text}"
    rounded: "{rounded.dialog}"
    width: "min(660px,calc(100vw - 32px))"
---

# nekonode 架構白板設計

以 YUI 11-18 原稿為白板基準。系統首頁與 VPS 分區採 `hub-map.yaml` 的座標、服務群組與來源註記。同一畫布也讀取其他組的快照和靜態輸出。線條、卡片與工具列見 `public/board.css`、`public/tech.css` 和 `public/board.jsx`。

## 色彩與字型

畫布、工具和目錄使用石墨灰，VPS 的入口、核心、資料與維運以分區底色和標籤區別。暖橘框標示互動中的卡片和連線，薄荷綠用於教學步驟，藍色用於來源連結與鍵盤焦點。卡片使用 Lucide 的元件圖示和 Simple Icons 的 Discord、GitHub 標誌。元件名稱最多兩行，滑過可讀取完整名稱。

Inter 搭配 Geist Mono 顯示 UI 和來源路徑，繁中使用系統字型。字型檔由本站提供。 [字型來源與版本](public/fonts/sources.json)

## 版面

`/architecture` 使用一列 L-11 nekonode 頁首，包含貓 logo、專案導覽、For Agents 和登出。白板工具列位於頁首下方，包含工作區切換、草稿、搜尋和圖文並排。畫布填滿剩餘空間。

桌面目錄寬 184–220px，可收成 40px 側邊條。圖文並排開啟後，右側說明寬 200–280px。760px 以下的目錄是可開合的抽屜，關閉時保留 36px 側邊條。手機的說明放在畫布下方，初始鏡頭優先讓第一張卡片可讀；「適合白板」可縮放至全圖。下方有縮放、小地圖與全螢幕。右上提供返回、還原排版、平移和框選。

## 互動

- 拖曳卡片可重排。點卡片展開說明，再點同一卡片收起。卡片右側箭頭進入下層。游標經過卡片與鍵盤聚焦會提示相關連線及目錄頁。連線可選取以查看協議和方向。
- ⌘K／Ctrl K 或搜尋按鈕開啟命令面板。方向鍵選結果、Enter 進入、Esc 返回原焦點。目錄支援方向鍵和 Enter。返回按鈕和瀏覽器歷史可回先前的白板。
- 流程頁支援播放、暫停與步進。光點沿當前教學連線移動，頁面切換使用約 280ms 的淡入及縮放。頁面進入背景會停用光點；系統要求減少動態效果時停用光點與平滑過場。方向和步驟次序仍可從箭頭和文字讀取。
- 全螢幕使用瀏覽器 API，備援以畫布填滿分頁。退出後保留當前鏡頭和卡片位置。「還原排版」重設當前頁，重整清除探索白板的排版調整。
- 函式白板可進入唯讀快照，讀取範圍依組別與來源白名單。草稿則複製當前圖進入可編輯畫布。分區、文字、元件與接線儲存在該瀏覽器的 IndexedDB，包含匯入 `.canvas` 及匯出 `.canvas` 和 `.drawio`。草稿頂列另有「用 draw.io 編輯」，在全螢幕面板開啟自架 draw.io（暗色、繁中、只留「儲存並退出／退出」），存回後可復原；手機上頂列會換行，按鈕不會被工具列蓋住。

## 原稿比對

同一瀏覽器和 viewport 下，左側是 YUI 11-18 demo，右側是登入後的 L-12 架構白板。白板保留相同的六張總覽卡與連線、石墨色畫布、目錄及操作位置。品牌、專案導覽與頁面名稱沿用 L-11 和目前專案的配置。 [桌面並排](../docs/ui/l12-compare-desktop.png) · [手機並排](../docs/ui/l12-compare-mobile.png) · [流程全螢幕](../docs/ui/l12-fullscreen.png)
