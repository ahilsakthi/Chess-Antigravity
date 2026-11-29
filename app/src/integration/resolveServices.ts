// Which AppServices the app boots with (L-3). Pure and injectable so the rule is unit-tested:
//   native Android app  → the real on-device services; a window.__GF_SERVICES__ is IGNORED (a page script, an injected
//                         WebView script or a stale test hook must never replace the real services in a release build);
//   plain browser       → window.__GF_SERVICES__ when present (Playwright / UI tests), else the in-memory demo services.
import type { AppServices } from '../ui/services';

export interface ResolveDeps {
  native: boolean;
  injected?: AppServices | undefined;
  createNative(): Promise<AppServices>;
  createDemo(): AppServices | Promise<AppServices>;
}

export async function resolveServices(d: ResolveDeps): Promise<AppServices> {
  if (d.native) return d.createNative();
  if (d.injected) return d.injected;
  return d.createDemo();
}
