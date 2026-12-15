// 用法：
//   node src/cli.ts --track 我=mic.wav --track 其他人=system.wav [--language zh] [--prompt "專有名詞"]
//                   [--out transcript.md] [--json transcript.json]
// STT 模型由環境變數決定（見 registry.ts），預設 Cloudflare Workers AI whisper-large-v3-turbo。
// 中文輸出預設轉成台灣繁體（STT_CHINESE_SCRIPT=simplified 或 off 可關掉）；STT_PROMPT 可放專有名詞。

import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { ChineseScript } from './postprocess.ts';
import { createProvider } from './registry.ts';
import { toMarkdown, transcribeMeeting, type Track } from './transcribe-meeting.ts';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      track: { type: 'string', multiple: true },
      language: { type: 'string' },
      prompt: { type: 'string' },
      title: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'string' },
    },
  });
  const specs = values.track ?? [];
  if (specs.length === 0) {
    console.error('用法：node src/cli.ts --track 我=mic.wav --track 其他人=system.wav [--out transcript.md]');
    process.exit(2);
  }
  const tracks: Track[] = [];
  for (const spec of specs) {
    const eq = spec.indexOf('=');
    if (eq <= 0) throw new Error(`--track 格式是「說話者=檔案.wav」：${spec}`);
    tracks.push({ speaker: spec.slice(0, eq), wav: new Uint8Array(await readFile(spec.slice(eq + 1))) });
  }

  const provider = createProvider();
  console.error(`[stt] 使用 ${provider.name}`);
  const lines = await transcribeMeeting(provider, tracks, {
    language: values.language,
    prompt: values.prompt ?? process.env.STT_PROMPT,
    chineseScript: (process.env.STT_CHINESE_SCRIPT as ChineseScript | undefined) ?? 'traditional',
    onProgress: (done, total) => console.error(`[stt] ${done}/${total}`),
  });

  const markdown = toMarkdown(lines, values.title);
  if (values.out) await writeFile(values.out, markdown);
  else process.stdout.write(markdown);
  if (values.json) await writeFile(values.json, `${JSON.stringify({ provider: provider.name, lines }, null, 2)}\n`);
}

main().catch((error: unknown) => {
  console.error(`[stt] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
