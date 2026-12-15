# 會議偵測與錄音轉文字（原型）

狀態：原型（2026-12-15）。程式在 `meeting-capture/`，用法見 `meeting-capture/README.md`。

## 目標

組員在 Discord、Zoom、Teams、Google Meet 等開語音會議時，Mac 自動問「要不要做會議記錄」。按下後錄音，會議結束自動產生逐字稿，之後接到白板（經聊天收件匣的篩選流程）。

## 做法與取捨

| 環節 | 選擇 | 為什麼 |
| --- | --- | --- |
| 偵測 | Core Audio 程式清單（`kAudioHardwarePropertyProcessObjectList`），每秒看哪個程式的 `kAudioProcessPropertyIsRunningInput` 為真，用 bundle id 比對會議 App | 與 Notion、Granola 相同：只看麥克風是否被會議 App 使用，不聽內容、不需要權限。macOS 14 以上。 |
| 防抖動 | 連續 3 秒才算開始，放開 15 秒才算結束；原生 App 優先於瀏覽器 | 避免語音輸入、短暫靜音誤判。數值是暫定，實測後再調。 |
| 詢問 | AppleScript 對話框，60 秒未回應視為不要 | 原型不必打包成 .app、也不用通知權限。之後改選單列 App 的原生通知。 |
| 系統音訊 | Core Audio process tap，透過 AudioTee（MIT，Swift CLI） | 不需要 BlackHole：不裝驅動、不建多重輸出裝置、不改使用者的音訊輸出、鍵盤音量照常。需要「系統錄音」權限，macOS 14.2 以上。 |
| 麥克風 | cpal（Rust，走 Core Audio） | 自己一軌，就能不靠說話者辨識分出「我／其他人」。 |
| 格式 | 兩軌各自 16 kHz 單聲道 16-bit WAV | Whisper 原生格式；30 秒約 0.96 MB，符合 Workers AI 單次上傳大小。 |
| STT | `SttProvider` 介面，預設 Cloudflare Workers AI `@cf/openai/whisper-large-v3-turbo` | 多語言（客戶不一定講中文）、專案已用 Workers AI、免費額度每天 10,000 neurons（約 200 分鐘）。 |
| 可替換 | `whisper-cpp`（本機離線）、`openai-compatible`（OpenAI、Groq、自架 Breeze-ASR-25 等） | 只改環境變數 `STT_PROVIDER`。 |
| 語言 | 偵測與錄音用 Rust，STT 用 TypeScript | 依 AGENTS.md：不碰前端的部分可用 Rust；STT 之後會被 Web 後端呼叫，所以用 TS。 |

### 為什麼不用 BlackHole

BlackHole 要管理員密碼裝 HAL 驅動。只裝它，喇叭會沒聲音，還得建「多重輸出裝置」並把系統輸出切過去。切過去後鍵盤調不了音量，藍牙耳機容易有取樣率與延遲問題；程式當掉沒切回來，使用者就沒聲音。會議 App 若指定了輸出裝置，切系統預設也錄不到。BlackHole 是 GPL-3.0，打包散佈也要注意授權。macOS 14.2 以上的 process tap 沒有這些問題。

## 隱私

- 偵測只讀「誰在用麥克風」，不錄音。
- 一定要使用者按「開始記錄」才錄。請在會議中告知其他人。
- 錄音與逐字稿只存在本機 `~/Documents/yui-cat-meetings/`。用預設 STT 時，音訊會送到 Cloudflare Workers AI（官方標示 zero data retention）；要完全不出電腦，改用 `whisper-cpp`。
- 金鑰只放環境變數，不進 git。

## 範圍外（這一版不做）

- macOS 14.2 以下、Windows。
- 只錄單一 App 的聲音（tap 可以指定 PID，但瀏覽器的聲音來自 helper 程序，先錄整個系統輸出）。
- 即時逐字稿、說話者辨識、摘要、上傳到 Web App 與白板。
- 打包成 .app、開機自動啟動。

## 驗證

自動測試（不需要 Mac）：

- `meeting-capture/stt`：`npm test`，WAV 讀寫與切段、三個 provider 的請求與回應解析（假的 fetch）、靜音跳過、雙軌合併。
- `meeting-capture/agent`：`cargo test`，App 辨識、會議開始／結束判斷、重新取樣與格式轉換；`cargo check --target aarch64-apple-darwin` 確認 macOS 程式碼可編譯。

在 Mac 上手動驗證：

1. `cargo run -- list`：開 Discord 語音，列表出現 `com.hnc.Discord`。
2. `cargo run -- record`：允許麥克風與系統錄音權限，播一段影片並說話，按 Enter，`transcript.md` 有「我」與「其他人」兩種行。
3. `cargo run`：進 Discord 語音 3 秒內跳出對話框；按「開始記錄」，離開語音約 15 秒後收到「逐字稿完成」通知。
