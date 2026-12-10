// 聊天收件匣的整理工作者：每輪最多整理一批（一次 AI 請求），自己一個迴圈，不拖慢 bot 的通知。
//
// 一批 = 同一個來源、依時間排序的待整理訊息：先用規則丟掉閒聊和佔位，剩下的最多約 batchChars 字送 AI。
// AI 有把握（≥ autoPostMin）的項目由 yui貓 直接貼上白板，其餘留在收件匣（Yui 2026-12-10 選「全自動＋可撤銷」）。
// 保護共用額度：兩次 AI 請求至少隔 gapMs；每天（台北日）最多 dailyRequests 次。

import { buildRequest, forModel, parseItems, type BatchMessage } from './classify.ts';
import { prefilter, type Prefilter } from './prefilter.ts';
import type { ChatStore, PendingMessage } from './store-chat.ts';

export interface ChatWorkerConfig {
  model: string;
  groupId: string;
  dailyRequests: number;
  gapMs: number;
  batchChars: number;
  autoPostMin: number;
  minConfidence: number;
  discordMinMessages: number;
  discordMaxWaitMs: number;
  retryAfterMs: number;
  /** 開始超過這麼久還是 running 的批次，視為被中斷（AI 請求本身最多約 2 分鐘）。 */
  staleAfterMs: number;
}
export const DEFAULT_CHAT_WORKER: Omit<ChatWorkerConfig, 'model' | 'groupId'> = {
  dailyRequests: 40, gapMs: 60_000, batchChars: 3000, autoPostMin: 0.7, minConfidence: 0.3,
  discordMinMessages: 40, discordMaxWaitMs: 2 * 3600_000, retryAfterMs: 30 * 60_000, staleAfterMs: 15 * 60_000,
};

interface Llm { create(body: unknown): Promise<any> }
interface Budget { guarded<T>(groupId: string, params: unknown, call: () => Promise<T>): Promise<T> }

/** 台北今天 00:00 的 UTC 時間。 */
export function taipeiDayStart(now: Date): Date {
  const t = new Date(now.getTime() + 8 * 3600_000);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - 8 * 3600_000);
}

/** 依序挑訊息：規則丟掉的記原因；留下的塞到字數上限為止（至少一則）。超過上限之後的訊息這批不碰。 */
export function packBatch(messages: PendingMessage[], batchChars: number) {
  const kept: PendingMessage[] = [];
  const dropped: Array<{ id: number; reason: Prefilter }> = [];
  let size = 0;
  for (const m of messages) {
    const verdict = prefilter(m);
    if (verdict !== 'keep') { dropped.push({ id: m.id, reason: verdict }); continue; }
    const cost = forModel(m.body).length + m.speaker.length + 30;
    // 到上限就停：之後的訊息（包括會被丟掉的）留到下一批，保持「一批 = 一段連續時間」。
    if (kept.length && size + cost > batchChars) break;
    kept.push(m);
    size += cost;
  }
  return { kept, dropped };
}

export function createChatWorker({ store, llm, budget, cfg, log, now = () => new Date() }: {
  store: ChatStore; llm: Llm; budget: Budget; cfg: ChatWorkerConfig; log: (o: object) => void; now?: () => Date;
}) {
  let lastCall = 0;
  let quotaUntil = 0;
  return {
    async tick(): Promise<Record<string, unknown>> {
      const at = now();
      if (at.getTime() - lastCall < cfg.gapMs) return { chat: 'wait' };
      if (at.getTime() < quotaUntil) return { chat: 'quota_wait' };
      const recovered = await store.recoverStale(new Date(at.getTime() - cfg.staleAfterMs));
      if (recovered) log({ ev: 'chat_inbox.recovered', batches: recovered });
      const source = await store.readySource({ now: at, discordMinMessages: cfg.discordMinMessages, discordMaxWaitMs: cfg.discordMaxWaitMs });
      if (!source) return { chat: 'idle' };
      const used = await store.requestsSince(taipeiDayStart(at));
      if (used >= cfg.dailyRequests) return { chat: 'daily_cap', used };

      const pending = await store.pending(source.id, at, 400);
      const { kept, dropped } = packBatch(pending, cfg.batchChars);
      const trigger = source.kind === 'discord' ? 'schedule' : 'upload';
      const batchId = await store.beginBatch(source.id, trigger, kept.map(m => m.id), dropped);
      if (!kept.length) {
        await store.finishBatch({ batchId, source, items: [], autoPostMin: cfg.autoPostMin, llmRequests: 0 });
        return { chat: 'dropped_only', dropped: dropped.length };
      }
      // 從這裡開始失敗（包括準備前文、組員名單），都要把訊息還回去，不然會一直卡在「整理中」。
      let called = false;
      try {
        const context: BatchMessage[] = await store.context(source.id, kept[0].sentAt, 3);
        const params = buildRequest({
          model: cfg.model, messages: kept, context, members: await store.memberNames(source.teamId),
          sourceLabel: source.label, sourceKind: source.kind, now: at,
        });
        lastCall = at.getTime();
        called = true;
        const response = await budget.guarded(cfg.groupId, params, () => llm.create(params));
        const text = (response?.content ?? []).find((b: any) => b?.type === 'text')?.text ?? '';
        const items = parseItems(text, kept, source.id, cfg.minConfidence);
        if (!items) throw Object.assign(new Error('invalid model output'), { code: 'INVALID_OUTPUT' });
        const result = await store.finishBatch({ batchId, source, items, autoPostMin: cfg.autoPostMin, llmRequests: 1 });
        log({ ev: 'chat_inbox.batch', source: source.id, kept: kept.length, dropped: dropped.length, ...result });
        return { chat: 'done', ...result };
      } catch (e: any) {
        const code = String(e?.code ?? 'ERROR');
        // 共用的每日額度被別人用完不是這批訊息的錯：等台北午夜額度重置再試，不扣重試次數，也先停手。
        const quota = code === 'E-QUOTA' || code === 'DAILY_LIMIT';
        if (quota) quotaUntil = taipeiDayStart(at).getTime() + 24 * 3600_000;
        await store.failBatch({
          batchId, code, llmRequests: called && !quota ? 1 : 0, countAttempt: !quota,
          retryAfter: quota ? new Date(quotaUntil) : new Date(at.getTime() + cfg.retryAfterMs),
        });
        log({ ev: 'chat_inbox.failed', source: source.id, error: code });
        return { chat: 'failed', error: code };
      }
    },
  };
}
