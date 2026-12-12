// Test doubles for the things mail-client does not own: the clock and the network.

/** Manual clock: time only moves when the test calls advance(). */
export class FakeClock {
  declare t: number;
  declare timers: { at: number; fn: () => void; id: number }[];
  declare seq: number;
  constructor(startMs = 0) {
    this.t = startMs;
    this.timers = [];
    this.seq = 0;
  }
  now() {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number) {
    const timer = { at: this.t + ms, fn, id: ++this.seq };
    this.timers.push(timer);
    return timer.id;
  }
  clearTimeout(id: number) {
    this.timers = this.timers.filter((t) => t.id !== id);
  }
  sleep(ms: number) {
    return new Promise<void>((resolve) => this.setTimeout(resolve, ms));
  }
  /** Move time forward, firing due timers in order, letting promises settle between them. */
  async advance(ms: number) {
    const target = this.t + ms;
    for (;;) {
      await flush();
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > target) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
    }
    this.t = target;
    await flush();
  }
}

// Code under test also does real fs/promises work (inbox staging, journal) on the thread pool. Fake time
// must not move on while that I/O is still in flight, or a timeout or poll on the fake clock overtakes I/O
// that is instant in real time and timing tests flake on slow runners. So wait until no fs request is open.
const fsInFlight = () => process.getActiveResourcesInfo().some((r) => r.startsWith('FSReq') || r === 'CloseReq');
export async function flush() {
  for (let round = 0; round < 2000; round++) {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    if (!fsInFlight()) return;
    await new Promise((r) => setTimeout(r, 1));
  }
}

/** Builds an MCP-style tools/call success body. */
export function toolResult(id: number, value: unknown, isError = false) {
  const result: { content: { type: string; text: string }[]; isError?: boolean } = { content: [{ type: 'text', text: JSON.stringify(value) }] };
  if (isError) result.isError = true;
  return { jsonrpc: '2.0', id, result };
}

/**
 * Fake fetch. `handler(rpc, req)` returns either a JSON-RPC body object
 * or { status, body, headers } for raw HTTP control. Records every request.
 */
export function fakeFetch(handler: (rpc: any, req: { url: any; init: any; calls: any[] }) => any) {
  const calls: any[] = [];
  const fn = async (url: any, init: any) => {
    const rpc = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, rpc, signal: init.signal });
    const out = await handler(rpc, { url, init, calls });
    if (out instanceof Error) throw out;
    const raw = out && out.status !== undefined ? out : { status: 200, body: out };
    const text = typeof raw.body === 'string' ? raw.body : JSON.stringify(raw.body ?? '');
    return new Response(text, {
      status: raw.status,
      headers: { 'content-type': 'application/json', ...(raw.headers || {}) },
    });
  };
  fn.calls = calls;
  return fn;
}

/** Default handler pieces for MCP handshake. */
export function handshake(rpc: any): any {
  if (rpc.method === 'initialize') {
    return { jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2024-11-05', capabilities: {} } };
  }
  if (rpc.method === 'notifications/initialized') return { status: 202, body: '' };
  return null;
}

/** A fetch that never answers until its AbortSignal fires (simulates a hung Hub). */
export function hangingFetch() {
  const calls: any[] = [];
  const fn = (url: any, init: any) => {
    const rpc = JSON.parse(init.body);
    calls.push({ rpc });
    const hs = handshake(rpc);
    if (hs) {
      const raw = hs.status !== undefined ? hs : { status: 200, body: hs };
      return Promise.resolve(new Response(typeof raw.body === 'string' ? raw.body : JSON.stringify(raw.body), { status: raw.status }));
    }
    return new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')));
    });
  };
  fn.calls = calls;
  return fn;
}
