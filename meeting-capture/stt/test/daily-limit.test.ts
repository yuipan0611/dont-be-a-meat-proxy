import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DailyLimitError, DailyLimitedProvider } from '../src/daily-limit.ts';
import { createProvider } from '../src/registry.ts';
import { transcribeMeeting } from '../src/transcribe-meeting.ts';
import type { ClipTranscript, SttProvider } from '../src/types.ts';
import { encodeWav } from '../src/wav.ts';

class CountingProvider implements SttProvider {
  readonly name = 'counting';
  readonly maxClipSec = 30;
  calls = 0;
  async transcribe(): Promise<ClipTranscript> {
    this.calls += 1;
    return { text: 'x', segments: [{ startSec: 0, endSec: 1, text: 'x' }] };
  }
}

function loud(seconds: number): Uint8Array {
  const samples = new Int16Array(seconds * 16000).fill(8000);
  return encodeWav({ sampleRate: 16000, channels: 1, samples });
}

async function withLedger(fn: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'stt-limit-'));
  try {
    await fn(join(dir, 'usage.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('超過每日上限就不送出，並記錄用量', () =>
  withLedger(async (ledgerPath) => {
    const inner = new CountingProvider();
    let now = new Date('2026-12-15T10:00:00Z');
    const p = new DailyLimitedProvider(inner, { limitSec: 60, ledgerPath, now: () => now });
    await p.transcribe({ wav: new Uint8Array(), durationSec: 30 });
    await p.transcribe({ wav: new Uint8Array(), durationSec: 30 });
    await assert.rejects(p.transcribe({ wav: new Uint8Array(), durationSec: 1 }), DailyLimitError);
    assert.equal(inner.calls, 2);
    assert.deepEqual(JSON.parse(await readFile(ledgerPath, 'utf8')), { '2026-12-15': 60 });
    // UTC 換日後重置。
    now = new Date('2026-12-16T00:00:01Z');
    await p.transcribe({ wav: new Uint8Array(), durationSec: 30 });
    assert.equal(inner.calls, 3);
  }));

test('整場會議超過剩餘額度時一段都不送', () =>
  withLedger(async (ledgerPath) => {
    const inner = new CountingProvider();
    const p = new DailyLimitedProvider(inner, { limitSec: 60, ledgerPath });
    await assert.rejects(transcribeMeeting(p, [{ speaker: '我', wav: loud(90) }]), /額度用完/);
    assert.equal(inner.calls, 0);
  }));

test('雲端 provider 預設有 200 分鐘上限，可設 unlimited；本機 whisper-cpp 沒有', () => {
  const cf = createProvider({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' });
  assert.ok(cf instanceof DailyLimitedProvider);
  const off = createProvider({ CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't', STT_DAILY_LIMIT_MIN: 'unlimited' });
  assert.ok(!(off instanceof DailyLimitedProvider));
  const local = createProvider({ STT_PROVIDER: 'whisper-cpp', WHISPER_CPP_MODEL: '/m.bin' });
  assert.ok(!(local instanceof DailyLimitedProvider));
});
