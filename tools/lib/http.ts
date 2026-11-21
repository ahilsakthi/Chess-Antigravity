// Node fetch-based HttpClient for build tools (CI). Tests inject a mock HttpClient instead.
import type { HttpClient, HttpRequest, HttpResponse } from '../../app/src/shared/platform.ts';

export function createFetchHttpClient(defaultTimeoutMs = 10000): HttpClient {
  return {
    async request(req: HttpRequest): Promise<HttpResponse> {
      const res = await fetch(req.url, {
        method: req.method,
        headers: { 'User-Agent': 'grandmaster-forge-build-tools', ...(req.headers ?? {}) },
        body: req.body,
        signal: AbortSignal.timeout(req.timeoutMs ?? defaultTimeoutMs),
      });
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k] = v; });
      return { status: res.status, headers, body: await res.text() };
    },
  };
}

/** HttpClient that always fails like a machine with no network (used for --offline). */
export const offlineHttpClient: HttpClient = {
  async request(req) { throw new Error(`offline mode: network disabled (${req.url})`); },
};
