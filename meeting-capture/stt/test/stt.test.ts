import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudflareWhisperProvider } from '../src/providers/cloudflare-whisper.ts';
import { OpenAiCompatibleProvider } from '../src/providers/openai-compatible.ts';
import { parseWhisperCppJson } from '../src/providers/whisper-cpp.ts';
import { createProvider } from '../src/registry.ts';
import { formatTimestamp, mergeLines, toMarkdown, transcribeMeeting } from '../src/transcribe-meeting.ts';
import type { AudioClip, ClipTranscript, SttProvider } from '../src/types.ts';
import { encodeWav, parseWav, splitWav } from '../src/wav.ts';

function tone(seconds: number, amplitude = 8000, sampleRate = 16000): Int16Array {
  const samples = new Int16Array(seconds * sampleRate);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  return samples;
}

test('WAV 編碼後能讀回同樣的樣本', () => {
  const samples = tone(1);
  const audio = parseWav(encodeWav({ sampleRate: 16000, channels: 1, samples }));
  assert.equal(audio.sampleRate, 16000);
  assert.equal(audio.channels, 1);
  assert.deepEqual(audio.samples, samples);
});

test('錄音中斷、data 長度寫 0 的 WAV 仍可讀', () => {
  const wav = encodeWav({ sampleRate: 16000, channels: 1, samples: tone(1) });
  new DataView(wav.buffer).setUint32(40, 0, true);
  assert.equal(parseWav(wav).samples.length, 16000);
});

test('依秒數切段，最後一段可以較短，offset 正確', () => {
  const clips = splitWav({ sampleRate: 16000, channels: 1, samples: tone(65) }, 30);
  assert.deepEqual(clips.map((c) => c.offsetSec), [0, 30, 60]);
  assert.deepEqual(clips.map((c) => c.durationSec), [30, 30, 5]);
  // 30 秒 16 kHz 單聲道 16-bit ≈ 0.96 MB，在 Cloudflare 教學的 1 MB 以內。
  assert.ok(clips[0]!.wav.byteLength < 1024 * 1024);
});

test('Cloudflare provider 送出 base64 音訊並解析分段', async () => {
  let sent: { url: string; body: Record<string, unknown>; auth: string } | undefined;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent = { url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).authorization! };
    return new Response(
      JSON.stringify({
        success: true,
        result: { text: '大家好 今天討論進度', segments: [{ start: 0.5, end: 2, text: ' 大家好' }, { start: 2, end: 4, text: '今天討論進度' }], transcription_info: { language: 'zh' } },
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  const provider = new CloudflareWhisperProvider({ accountId: 'acct', apiToken: 'tok', fetch: fakeFetch });
  const wav = encodeWav({ sampleRate: 16000, channels: 1, samples: tone(1) });
  const result = await provider.transcribe({ wav, durationSec: 1 }, { language: 'zh' });
  assert.equal(sent!.url, 'https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/openai/whisper-large-v3-turbo');
  assert.equal(sent!.auth, 'Bearer tok');
  assert.equal(sent!.body.language, 'zh');
  assert.equal(sent!.body.vad_filter, true);
  assert.equal(Buffer.from(String(sent!.body.audio), 'base64').byteLength, wav.byteLength);
  assert.equal(result.language, 'zh');
  assert.deepEqual(result.segments[0], { startSec: 0.5, endSec: 2, text: '大家好' });
});

test('Cloudflare 回錯誤時丟出可讀的訊息', async () => {
  const fakeFetch = (async () =>
    new Response(JSON.stringify({ success: false, errors: [{ message: 'Authentication error' }] }), { status: 401 })) as unknown as typeof fetch;
  const provider = new CloudflareWhisperProvider({ accountId: 'a', apiToken: 't', fetch: fakeFetch });
  await assert.rejects(provider.transcribe({ wav: new Uint8Array(), durationSec: 0 }), /Authentication error/);
});

test('OpenAI 相容 provider 用 multipart 送出並解析 verbose_json', async () => {
  let form: FormData | undefined;
  let url = '';
  const fakeFetch = (async (u: string, init: RequestInit) => {
    url = u;
    form = init.body as FormData;
    return new Response(JSON.stringify({ text: 'hello there', language: 'en', segments: [{ start: 0, end: 1.2, text: 'hello there' }] }));
  }) as unknown as typeof fetch;
  const provider = new OpenAiCompatibleProvider({ baseUrl: 'http://localhost:8000/v1/', model: 'breeze-asr-25', fetch: fakeFetch });
  const result = await provider.transcribe({ wav: encodeWav({ sampleRate: 16000, channels: 1, samples: tone(1) }), durationSec: 1 });
  assert.equal(url, 'http://localhost:8000/v1/audio/transcriptions');
  assert.equal(form!.get('model'), 'breeze-asr-25');
  assert.equal(form!.get('response_format'), 'verbose_json');
  assert.equal(result.segments[0]!.text, 'hello there');
});

test('whisper.cpp 的 JSON 輸出轉成秒數分段', () => {
  const result = parseWhisperCppJson({
    result: { language: 'en' },
    transcription: [{ offsets: { from: 0, to: 1500 }, text: ' Hi' }, { offsets: { from: 1500, to: 3000 }, text: ' all' }],
  });
  assert.deepEqual(result.segments, [{ startSec: 0, endSec: 1.5, text: 'Hi' }, { startSec: 1.5, endSec: 3, text: 'all' }]);
  assert.equal(result.text, 'Hi all');
});

test('registry 預設是 Cloudflare，未知名稱會報錯', () => {
  const provider = createProvider({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' });
  assert.equal(provider.name, 'cloudflare:@cf/openai/whisper-large-v3-turbo');
  assert.throws(() => createProvider({}), /CLOUDFLARE_ACCOUNT_ID/);
  assert.throws(() => createProvider({ STT_PROVIDER: 'nope' }), /不認得/);
  assert.equal(createProvider({ STT_PROVIDER: 'openai-compatible', STT_BASE_URL: 'http://x/v1', STT_MODEL: 'm' }).name, 'openai-compatible:m');
});

test('兩條音軌合併成依時間排序的逐字稿，靜音切片不送出', async () => {
  const calls: { offset: number; duration: number }[] = [];
  class FakeProvider implements SttProvider {
    readonly name = 'fake';
    readonly maxClipSec = 10;
    async transcribe(clip: AudioClip): Promise<ClipTranscript> {
      calls.push({ offset: 0, duration: clip.durationSec });
      return { text: 'x', segments: [{ startSec: 1, endSec: 2, text: `第${calls.length}段` }] };
    }
  }
  const mic = new Int16Array(16000 * 20);
  mic.set(tone(10), 0); // 前 10 秒有聲音，後 10 秒靜音
  const others = tone(10);
  const lines = await transcribeMeeting(new FakeProvider(), [
    { speaker: '我', wav: encodeWav({ sampleRate: 16000, channels: 1, samples: mic }) },
    { speaker: '其他人', wav: encodeWav({ sampleRate: 16000, channels: 1, samples: others }) },
  ]);
  assert.equal(calls.length, 2);
  assert.deepEqual(lines.map((l) => l.speaker), ['我', '其他人']);
});

test('同一人間隔很短的句子會合併；中文不加空白、英文加空白', () => {
  const merged = mergeLines([
    { speaker: 'A', startSec: 0, endSec: 1, text: '我們' },
    { speaker: 'A', startSec: 1.5, endSec: 2, text: '開始吧' },
    { speaker: 'B', startSec: 3, endSec: 4, text: 'ok' },
    { speaker: 'B', startSec: 4.2, endSec: 5, text: 'sounds good' },
  ]);
  assert.deepEqual(merged.map((l) => l.text), ['我們開始吧', 'ok sounds good']);
  assert.equal(formatTimestamp(3725), '1:02:05');
  assert.match(toMarkdown(merged), /- \*\*00:00 A\*\*：我們開始吧/);
});

test('簡體轉台灣繁體、重複幻覺只留一次、相鄰重複分段去掉', async () => {
  const { cleanSegments, collapseRepeats } = await import('../src/postprocess.ts');
  assert.equal(collapseRepeats('转到另外一个LAB去转到另外一个LAB去转到另外一个LAB去好'), '转到另外一个LAB去好');
  const cleaned = cleanSegments([
    { startSec: 0, endSec: 2, text: '我们看这个软件的饱和度' },
    { startSec: 2, endSec: 4, text: '我们看这个软件的饱和度' },
    { startSec: 4, endSec: 5, text: 'Next slide please' },
  ]);
  assert.deepEqual(cleaned.map((s) => s.text), ['我們看這個軟體的飽和度', 'Next slide please']);
  assert.equal(cleanSegments([{ startSec: 0, endSec: 1, text: '软件' }], 'off')[0]!.text, '软件');
});

test('同一人講很久時每 30 秒換一行，不會整段擠成一行', () => {
  const lines = Array.from({ length: 20 }, (_, i) => ({ speaker: '我', startSec: i * 5, endSec: i * 5 + 5, text: `第${i}句` }));
  const merged = mergeLines(lines);
  assert.ok(merged.length >= 4, `got ${merged.length}`);
  assert.ok(merged.every((l) => l.endSec - l.startSec <= 30));
});

test('中文後的半形標點改全形，英文不動', async () => {
  const { fullWidthPunctuation } = await import('../src/postprocess.ts');
  assert.equal(fullWidthPunctuation('大家好,今天討論進度, Next, let us go!'), '大家好，今天討論進度，Next, let us go!');
});
