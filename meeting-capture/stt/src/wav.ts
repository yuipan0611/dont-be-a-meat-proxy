// 讀寫 16-bit PCM WAV，並依秒數切段。
// 錄音端固定輸出 16 kHz 單聲道 16-bit，這也是 Whisper 系列模型的原生格式。

import type { AudioClip } from './types.ts';

export interface PcmAudio {
  sampleRate: number;
  channels: number;
  /** 交錯排列的 16-bit 樣本。 */
  samples: Int16Array;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

export function parseWav(bytes: Uint8Array): PcmAudio {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12 || readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    throw new Error('不是 WAV 檔（缺少 RIFF/WAVE 標頭）');
  }
  let offset = 12;
  let format: { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number } | undefined;
  while (offset + 8 <= bytes.byteLength) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      format = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!format) throw new Error('WAV 的 data 出現在 fmt 之前');
      if (format.audioFormat !== 1 || format.bitsPerSample !== 16) {
        throw new Error(`只支援 16-bit PCM WAV（收到 format=${format.audioFormat}, bits=${format.bitsPerSample}）`);
      }
      // 錄音被中斷時 data 長度可能是 0 或超過檔案，改用實際剩下的位元組。
      const available = bytes.byteLength - body;
      const length = size === 0 || size > available ? available : size;
      const usable = length - (length % 2);
      const samples = new Int16Array(usable / 2);
      for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(body + i * 2, true);
      return { sampleRate: format.sampleRate, channels: format.channels, samples };
    }
    offset = body + size + (size % 2);
  }
  throw new Error('WAV 檔裡找不到 data 區塊');
}

export function encodeWav(audio: PcmAudio): Uint8Array {
  const dataBytes = audio.samples.length * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, audio.channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * audio.channels * 2, true);
  view.setUint16(32, audio.channels * 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < audio.samples.length; i += 1) view.setInt16(44 + i * 2, audio.samples[i]!, true);
  return bytes;
}

export function durationSec(audio: PcmAudio): number {
  return audio.samples.length / audio.channels / audio.sampleRate;
}

export interface TimedClip extends AudioClip {
  /** 這段在整個錄音裡的起點（秒）。 */
  offsetSec: number;
}

/** 依固定秒數切段（以完整 frame 為單位，不會切在聲道中間）。 */
export function splitWav(audio: PcmAudio, maxClipSec: number): TimedClip[] {
  if (!(maxClipSec > 0)) throw new Error('maxClipSec 必須大於 0');
  const framesPerClip = Math.max(1, Math.floor(maxClipSec * audio.sampleRate));
  const totalFrames = Math.floor(audio.samples.length / audio.channels);
  const clips: TimedClip[] = [];
  for (let frame = 0; frame < totalFrames; frame += framesPerClip) {
    const end = Math.min(totalFrames, frame + framesPerClip);
    const samples = audio.samples.subarray(frame * audio.channels, end * audio.channels);
    clips.push({
      wav: encodeWav({ sampleRate: audio.sampleRate, channels: audio.channels, samples }),
      durationSec: (end - frame) / audio.sampleRate,
      offsetSec: frame / audio.sampleRate,
    });
  }
  return clips;
}

/** 整段的方均根音量（0–1）。用來跳過整段都是靜音的切片，省下 STT 額度。 */
export function rmsLevel(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i]! / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}
