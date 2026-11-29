import { useCallback, useEffect, useRef, useState } from 'react';
import { allowScreenOff, keepScreenOn } from '../platform/keepAwake';
import { useServices } from './ServicesContext';
import type { FileExportOutcome, PuzzlePackProgress } from './services';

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

/**
 * Keeps the screen awake while `active` and the player's setting allows it (L-2). Native: the KeepAwake plugin
 * (FLAG_KEEP_SCREEN_ON); off-device: the Screen Wake Lock API when present. Never throws: a phone without either simply
 * lets the screen time out.
 */
export function useKeepAwake(active: boolean, enabled = true): void {
  useEffect(() => {
    if (!active || !enabled) return;
    void keepScreenOn().catch(() => undefined);
    return () => { void allowScreenOff().catch(() => undefined); };
  }, [active, enabled]);
}

export function newClientId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface ExportNotice { tone: 'ok' | 'note' | 'error'; text: string }

/**
 * Turns a native file hand-off result into the text the player sees (C-1). Success text appears ONLY when the native
 * layer confirmed the save / share (`ok === true`); a dismissed picker is "not saved"; a failure shows its reason.
 */
export function exportNotice(r: FileExportOutcome, successText: string): ExportNotice {
  if (r.ok === true) return { tone: 'ok', text: successText };
  if (r.cancelled) return { tone: 'note', text: 'Not saved: you closed the save / share window.' };
  return { tone: 'error', text: `Not saved: ${r.error ?? 'the phone did not confirm the save'}.` };
}

/** First-run puzzle-pack import state (C-3), live. */
export function usePuzzlePack(): PuzzlePackProgress {
  const s = useServices();
  const [p, setP] = useState<PuzzlePackProgress>(() => s.puzzlePack.progress());
  useEffect(() => {
    setP(s.puzzlePack.progress());
    return s.puzzlePack.subscribe(setP);
  }, [s]);
  return p;
}
