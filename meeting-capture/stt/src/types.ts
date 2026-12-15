// 可替換的語音轉文字（STT）介面。
// 每個模型（Cloudflare Workers AI、本機 whisper.cpp、OpenAI 相容端點……）各寫一個 SttProvider，
// 其他程式只認這個介面，所以換模型只要改設定，不用改呼叫端。

/** 一段 16-bit PCM 單聲道 WAV 音訊。 */
export interface AudioClip {
  /** 完整的 WAV 檔位元組（含 44-byte header）。 */
  wav: Uint8Array;
  /** 這段音訊的長度（秒）。 */
  durationSec: number;
}

export interface TranscribeOptions {
  /** ISO 639-1 語言代碼，例如 "zh"、"en"、"ja"。不給就讓模型自己判斷（客戶不一定都講中文）。 */
  language?: string;
  /** 給模型的提示詞，例如專有名詞清單，可提升人名、產品名的辨識。 */
  prompt?: string;
  signal?: AbortSignal;
}

/** 一段有時間戳的文字，時間相對於傳入的 AudioClip 開頭。 */
export interface Segment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface ClipTranscript {
  text: string;
  segments: Segment[];
  /** 模型判斷的語言（若有回傳）。 */
  language?: string;
}

export interface SttProvider {
  /** 顯示用名稱，例如 "cloudflare:@cf/openai/whisper-large-v3-turbo"。 */
  readonly name: string;
  /** 每次送出的音訊最長幾秒；呼叫端會依此切段。 */
  readonly maxClipSec: number;
  transcribe(clip: AudioClip, options?: TranscribeOptions): Promise<ClipTranscript>;
}

/** 會議逐字稿的一行：誰、何時、說了什麼。 */
export interface TranscriptLine {
  speaker: string;
  startSec: number;
  endSec: number;
  text: string;
}
