# 會議記錄原型（yui貓 會議記錄）

在 Mac 上自動偵測語音會議（Discord、Zoom、Teams、Meet…），問你要不要做會議記錄，
按「開始記錄」後錄下兩條音軌，會議結束自動轉成逐字稿。

- **偵測**：只看「哪個 App 正在用麥克風」（Core Audio 的程式清單），不聽內容。和 Notion、Granola 的做法相同。
- **錄音**：不用 BlackHole、不改音訊輸出設定。
  - `mic.wav`＝你自己（麥克風）
  - `system.wav`＝其他人（電腦播放的聲音，用 Core Audio process tap，macOS 14.2+）
- **轉文字**：`stt/` 是可替換的 STT 介面，預設 Cloudflare Workers AI `whisper-large-v3-turbo`（多語言）。

設計與取捨見 [docs/specs/meeting-capture.md](../docs/specs/meeting-capture.md)。

## 需要

- macOS 14.2 以上
- Rust（`rustup`）、Node 22.18 以上
- [AudioTee](https://github.com/makeusabrew/audiotee)（MIT，系統音訊擷取 CLI）：
  ```bash
  git clone https://github.com/makeusabrew/audiotee.git && cd audiotee
  swift build -c release
  # 執行檔在 .build/release/audiotee，把路徑設給 AUDIOTEE_BIN 或放進 PATH
  ```
- Cloudflare 帳號 ID 與有 Workers AI 權限的 API token（免費額度每天 10,000 neurons，約 200 分鐘音訊）

## 使用

```bash
cd meeting-capture/stt && npm install && cd ..
export CLOUDFLARE_ACCOUNT_ID=...      # 不要寫進 git
export CLOUDFLARE_API_TOKEN=...
export AUDIOTEE_BIN=/path/to/audiotee

cd agent
cargo run --release -- list     # 看看現在誰在用麥克風
cargo run --release -- record   # 手動錄一段，按 Enter 停止並轉文字
cargo run --release             # 常駐偵測（watch）
```

第一次錄音時 macOS 會問兩個權限：**麥克風**、**系統錄音**（「僅限系統音訊錄製」）。
請允許給執行它的終端機（Terminal / iTerm）。

結果存在 `~/Documents/yui-cat-meetings/<時間>_<App>/`：`mic.wav`、`system.wav`、`transcript.md`、`transcript.json`。

> 建議戴耳機：用喇叭時麥克風也會收到別人的聲音，逐字稿會出現重複的句子。

## 換 STT 模型

只改環境變數，不用改程式（`stt/src/registry.ts`）：

| `STT_PROVIDER` | 需要的設定 | 說明 |
|---|---|---|
| `cloudflare`（預設） | `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`、可選 `STT_MODEL` | 雲端、多語言、免費額度 |
| `whisper-cpp` | `WHISPER_CPP_MODEL`（ggml 模型檔）、可選 `WHISPER_CPP_BIN` | 本機離線，`brew install whisper-cpp` |
| `openai-compatible` | `STT_BASE_URL`、`STT_MODEL`、可選 `STT_API_KEY` | OpenAI、Groq，或自架伺服器跑 Breeze-ASR-25 等模型 |

**每日上限（避免帳單）**：雲端 provider 預設每天最多轉 200 分鐘（Cloudflare 免費額度每天 10,000 neurons ≈ 214 分鐘，UTC 00:00＝台灣早上 8 點重置）。
整場會議超過剩餘額度時一段都不送，錄音檔保留，隔天再轉或改用 `whisper-cpp`。用 `STT_DAILY_LIMIT_MIN` 調整（`unlimited` 取消），用量記在 `~/.config/meeting-capture/stt-usage.json`。
Cloudflare 帳號維持 **Workers Free** 方案時，額度用完只會被拒絕，不會收費。

**中文用字**：Whisper 常輸出簡體，預設會用 OpenCC 轉成台灣繁體（`STT_CHINESE_SCRIPT=off` 可關掉）。
`STT_PROMPT` 可以放課名、人名等專有名詞，提升辨識。同一句連續重複三次以上（Whisper 的幻覺）只會留一次。

要接新的模型：在 `stt/src/providers/` 實作 `SttProvider`（`stt/src/types.ts`），再到 `registry.ts` 加一個 case。

單獨轉檔：

```bash
cd meeting-capture/stt
node src/cli.ts --track 我=mic.wav --track 其他人=system.wav --language zh --out transcript.md
```

## 測試

```bash
cd meeting-capture/stt && npm test          # TypeScript：WAV、切段、各 provider（假的 fetch）、合併
cd meeting-capture/agent && cargo test      # Rust：App 辨識、會議開始/結束判斷、音訊轉換
```

Core Audio、AudioTee、麥克風的部分要在 Mac 上手動驗證（見規格文件的「驗證」）。
