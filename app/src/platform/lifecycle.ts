// App pause/resume -> gameService.onAppPause / onAppResume (D-17: the clock freezes whenever the app leaves
// the foreground; every pause is logged by gameService). Sources, all de-duplicated into one transition stream:
//  1. @capacitor/app "appStateChange" (if installed),
//  2. the "pause"/"resume" document events Capacitor's Android bridge always fires (Cordova compatibility),
//  3. document "visibilitychange" (desktop/Playwright and a safety net).
// A killed process cannot fire "pause": gameService.getActiveGame() on start-up handles that case.
import { AppPlugin, hasNativePlugin, type PluginListenerHandle } from './plugins';

export interface LifecycleCallbacks {
  onPause(): void | Promise<void>;
  onResume(): void | Promise<void>;
  /** Called if a callback throws; defaults to swallowing (never break the WebView event loop). */
  onError?(e: unknown): void;
}

/** Starts watching; returns a function that stops watching. */
export function watchAppLifecycle(cb: LifecycleCallbacks): () => void {
  let state: 'active' | 'paused' = typeof document !== 'undefined' && document.visibilityState === 'hidden' ? 'paused' : 'active';
  let chain: Promise<void> = Promise.resolve();

  const transition = (next: 'active' | 'paused') => {
    if (next === state) return;
    state = next;
    // Run callbacks strictly in order (a pause write must finish before the matching resume runs).
    chain = chain.then(async () => {
      try { await (next === 'paused' ? cb.onPause() : cb.onResume()); } catch (e) { cb.onError?.(e); }
    });
  };

  const onPauseEvt = () => transition('paused');
  const onResumeEvt = () => transition('active');
  const onVisibility = () => transition(document.visibilityState === 'hidden' ? 'paused' : 'active');

  const cleanups: (() => void)[] = [];
  if (typeof document !== 'undefined') {
    document.addEventListener('pause', onPauseEvt);
    document.addEventListener('resume', onResumeEvt);
    document.addEventListener('visibilitychange', onVisibility);
    cleanups.push(() => {
      document.removeEventListener('pause', onPauseEvt);
      document.removeEventListener('resume', onResumeEvt);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }
  if (hasNativePlugin('App')) {
    let handle: PluginListenerHandle | null = null;
    let stopped = false;
    void AppPlugin.addListener('appStateChange', (s) => transition(s.isActive ? 'active' : 'paused')).then((h) => {
      if (stopped) void h.remove(); else handle = h;
    });
    cleanups.push(() => { stopped = true; void handle?.remove(); });
  }
  return () => { for (const c of cleanups.splice(0)) c(); };
}
