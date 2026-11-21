// HttpClient (app/src/shared/platform.ts) over CapacitorHttp: native Android HTTP, no CORS, no WebView fetch
// for Lichess (BRD Invariant 4). Queueing / 429 backoff are the LICHESS module's job (app/src/lichess/queue.ts).
import { CapacitorHttp } from '@capacitor/core';
import type { HttpClient, HttpRequest, HttpResponse } from '../shared/platform';

const DEFAULT_TIMEOUT_MS = 30_000;

export class HttpTransportError extends Error {
  readonly code = 'HTTP_TRANSPORT';
  constructor(message: string, cause?: unknown) { super(message, { cause }); this.name = 'HttpTransportError'; }
}

function normaliseHeaders(h: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) out[k.toLowerCase()] = String(v);
  return out;
}

/** CapacitorHttp parses application/json bodies into objects; the port promises the raw text. */
function bodyAsText(data: unknown): string {
  if (data == null) return '';
  if (typeof data === 'string') return data;
  return JSON.stringify(data);
}

export function createCapacitorHttpClient(): HttpClient {
  return {
    async request(req: HttpRequest): Promise<HttpResponse> {
      const timeout = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      try {
        const res = await CapacitorHttp.request({
          url: req.url,
          method: req.method,
          headers: req.headers ?? {},
          data: req.body,
          connectTimeout: timeout,
          readTimeout: timeout,
          responseType: 'text',
          // URLs are built (and encoded) by the caller.
          shouldEncodeUrlParams: false,
        });
        return { status: res.status, headers: normaliseHeaders(res.headers), body: bodyAsText(res.data) };
      } catch (e) {
        // Offline, DNS failure, TLS failure or timeout. Never include headers (may carry the bearer token).
        let host = 'server';
        try { host = new URL(req.url).host; } catch { /* malformed URL */ }
        throw new HttpTransportError(`request to ${host} failed`, e);
      }
    },
  };
}
