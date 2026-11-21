import type { HttpClient, HttpRequest, HttpResponse, SecretStore, TimeSource, Connectivity, IdSource } from '../../src/shared/platform';
import type { Scheduler } from '../../src/lichess/queue';

/** Deterministic clock + scheduler. advance() fires due timers in order and flushes promises. */
export class FakeClock implements TimeSource, Scheduler {
  now = Date.UTC(2026, 10, 21, 12, 0, 0);
  private seq = 0;
  private timers: Array<{ id: number; at: number; cb: () => void }> = [];
  nowMs = () => this.now;
  nowIso = () => new Date(this.now).toISOString();
  setTimeout = (cb: () => void, ms: number): unknown => {
    const id = ++this.seq;
    this.timers.push({ id, at: this.now + Math.max(0, ms), cb });
    return id;
  };
  clearTimeout = (h: unknown): void => { this.timers = this.timers.filter((t) => t.id !== h); };
  async advance(ms: number): Promise<void> {
    const target = this.now + ms;
    await flush();
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const t = this.timers[0];
      if (!t || t.at > target) break;
      this.timers.shift();
      this.now = t.at;
      t.cb();
      await flush();
    }
    this.now = target;
    await flush();
  }
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
}

type Responder = (req: HttpRequest) => HttpResponse | Promise<HttpResponse>;
export const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse =>
  ({ status, headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

/** Mock HttpClient: first matching route wins; records every call and in-flight concurrency. */
export class MockHttp implements HttpClient {
  calls: HttpRequest[] = [];
  inFlight = 0;
  maxInFlight = 0;
  private routes: Array<{ match: (r: HttpRequest) => boolean; respond: Responder }> = [];
  on(match: string | RegExp | ((r: HttpRequest) => boolean), respond: Responder | HttpResponse): this {
    const m = typeof match === 'function' ? match
      : typeof match === 'string' ? (r: HttpRequest) => r.url.startsWith(match)
        : (r: HttpRequest) => match.test(r.url);
    this.routes.push({ match: m, respond: typeof respond === 'function' ? respond : () => respond });
    return this;
  }
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const route = this.routes.find((r) => r.match(req));
      if (!route) return json(404, { error: 'not mocked' });
      return await route.respond(req);
    } finally {
      this.inFlight--;
    }
  }
}

/** A promise you resolve by hand (simulates a slow network). */
export function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

export class MemorySecrets implements SecretStore {
  map = new Map<string, string>();
  async get(k: string) { return this.map.get(k) ?? null; }
  async set(k: string, v: string) { this.map.set(k, v); }
  async remove(k: string) { this.map.delete(k); }
}

export class ToggleConnectivity implements Connectivity {
  online = true;
  async isOnline() { return this.online; }
}

export function seqIds(prefix = 'id'): IdSource {
  let n = 0;
  return { newId: () => `${prefix}-${++n}` };
}
