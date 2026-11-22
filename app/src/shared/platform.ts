// Platform abstractions. Production adapters (Capacitor) and test adapters (Node/sql.js/mocks)
// both implement these, so domain code never imports Capacitor directly.

/** Async SQLite access. Production: @capacitor-community/sqlite. Tests: sql.js (app/src/data/sqljsDb.ts). */
export interface Db {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Runs fn inside BEGIN/COMMIT; ROLLBACK on throw. Nested calls join the outer transaction. */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  /** Raw bytes of the whole database file (backup). */
  exportBytes(): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}
/** Production: CapacitorHttp (native, no CORS). Tests: mock. */
export interface HttpClient {
  request(req: HttpRequest): Promise<HttpResponse>;
}

/** Production: Android Keystore-backed secure storage. Never SQLite, never backups (Invariant 4). */
export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Injectable time source for deterministic tests. */
export interface TimeSource {
  nowMs(): number;
  nowIso(): string;
}
export const systemTime: TimeSource = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

export interface IdSource { newId(): string; }
export const cryptoIds: IdSource = { newId: () => crypto.randomUUID() };

/** Optional connectivity probe used to pause Lichess features offline. */
export interface Connectivity { isOnline(): Promise<boolean>; }

/**
 * Long-lived NDJSON GET (Lichess Board API game streams). The HttpClient returns whole bodies only, so the platform
 * provides a streaming implementation. Game streams are exempt from the single-flight Lichess queue.
 */
export interface LineStream { close(): void; readonly done: Promise<void>; }
export interface NdjsonStreamClient { open(req: HttpRequest, onLine: (line: string) => void): LineStream; }
