// UI-only state (zustand). Domain state lives in services; nothing here is persisted except seen glossary terms.
import { create } from 'zustand';
import type { RouteName } from './services';

export interface NavState {
  route: RouteName;
  params: Record<string, string>;
  /** True while a live game is in progress: the bottom nav is hidden (Invariant 2 — the only exits are finish/resign/draw). */
  locked: boolean;
  go(route: RouteName, params?: Record<string, string>): void;
  setLocked(locked: boolean): void;
}

export const useNav = create<NavState>((set) => ({
  route: 'plan',
  params: {},
  locked: false,
  go: (route, params = {}) => set({ route, params }),
  setLocked: (locked) => set({ locked }),
}));

const SEEN_KEY = 'gf.seenTerms';
function loadSeen(): Record<string, true> {
  try { return JSON.parse(globalThis.localStorage?.getItem(SEEN_KEY) ?? '{}') as Record<string, true>; } catch { return {}; }
}

export interface UiState {
  theme: 'system' | 'light' | 'dark';
  setTheme(t: UiState['theme']): void;
  /** PGN text handed to the app by the Android share sheet (FR-LICH-05); the Review screen offers to import it. */
  sharedPgn: string | null;
  setSharedPgn(text: string | null): void;
  seenTerms: Record<string, true>;
  markSeen(id: string): void;
}

export const useUi = create<UiState>((set, get) => ({
  theme: 'system',
  setTheme: (theme) => set({ theme }),
  sharedPgn: null,
  setSharedPgn: (sharedPgn) => set({ sharedPgn }),
  seenTerms: loadSeen(),
  markSeen: (id) => {
    if (get().seenTerms[id]) return;
    const seenTerms = { ...get().seenTerms, [id]: true as const };
    set({ seenTerms });
    try { globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify(seenTerms)); } catch { /* storage unavailable */ }
  },
}));

/** Which component instance "owns" the first use of a term in this session (stable across StrictMode re-renders). */
export const termFirstOwner = new Map<string, string>();

/**
 * After "Delete all data" (FR-DATA-03, L-4): every `gf.*` key the app keeps in localStorage (seen glossary terms and any
 * other UI convenience) is removed and the in-memory copies are reset. Storage errors are ignored (private windows).
 */
export function clearLocalAppData(): void {
  try {
    const ls = globalThis.localStorage;
    if (ls) {
      const keys: string[] = [];
      for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k && k.startsWith('gf.')) keys.push(k); }
      for (const k of keys) ls.removeItem(k);
    }
  } catch { /* storage unavailable */ }
  useUi.setState({ theme: 'system', seenTerms: {}, sharedPgn: null });
  termFirstOwner.clear();
}

export function resetUiStores(): void {
  useNav.setState({ route: 'plan', params: {}, locked: false });
  useUi.setState({ theme: 'system', seenTerms: {}, sharedPgn: null });
  termFirstOwner.clear();
  try { globalThis.localStorage?.removeItem(SEEN_KEY); } catch { /* ignore */ }
}
