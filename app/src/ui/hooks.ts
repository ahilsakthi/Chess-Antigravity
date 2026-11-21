import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncState<T> { data: T | undefined; error: string | null; loading: boolean; reload(): void; setData(d: T): void; }

/** Runs an async loader on mount / when deps change. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fnRef.current().then(
      (d) => { if (alive) { setData(d); setError(null); setLoading(false); } },
      (e: unknown) => { if (alive) { setError(errorText(e)); setLoading(false); } },
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

export function errorText(e: unknown): string { return e instanceof Error ? e.message : String(e); }

/** Re-renders every `ms` while active (clock display). */
export function useNow(active: boolean, ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

/** navigator.onLine tracker (Lichess features degrade offline — Invariant 6). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

/**
 * Foreground/background lifecycle (D-17). Uses the Page Visibility API, which Android WebView fires when the
 * app goes to the background (call, home button, screen off). The integrator may additionally wire
 * Capacitor's App `pause`/`resume` events to the same callbacks.
 */
export function useAppLifecycle(handlers: { onBackground(): void; onForeground(): void }, active = true): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    if (!active) return;
    const onVis = () => {
      if (document.visibilityState === 'hidden') ref.current.onBackground();
      else ref.current.onForeground();
    };
    const onHide = () => ref.current.onBackground();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', onHide); };
  }, [active]);
}

interface WakeLockLike { release(): Promise<void>; }
interface WakeLockNav { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> }; }

/**
 * Keep the screen awake during games (§6.2). Placeholder: uses the Screen Wake Lock web API when present
 * (Android WebView supports it); the integrator can swap in a native Capacitor keep-awake plugin.
 */
export function useKeepAwake(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockLike | null = null;
    let cancelled = false;
    const nav = (typeof navigator === 'undefined' ? {} : navigator) as WakeLockNav;
    nav.wakeLock?.request('screen').then((l) => { if (cancelled) void l.release(); else lock = l; }).catch(() => { /* not supported */ });
    return () => { cancelled = true; void lock?.release().catch(() => undefined); };
  }, [active]);
}

export function newClientId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Triggers a file download / share of text or bytes (Android: the WebView hands it to the share sheet / SAF). */
export function saveFile(fileName: string, data: string | Uint8Array, mime = 'application/octet-stream'): void {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const part: BlobPart = typeof data === 'string' ? data : new Uint8Array(data);
  const url = URL.createObjectURL(new Blob([part], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
