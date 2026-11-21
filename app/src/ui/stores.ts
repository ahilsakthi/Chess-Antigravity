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
  seenTerms: Record<string, true>;
  markSeen(id: string): void;
}

export const useUi = create<UiState>((set, get) => ({
  theme: 'system',
  setTheme: (theme) => set({ theme }),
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

export function resetUiStores(): void {
  useNav.setState({ route: 'plan', params: {}, locked: false });
  useUi.setState({ theme: 'system', seenTerms: {} });
  termFirstOwner.clear();
  try { globalThis.localStorage?.removeItem(SEEN_KEY); } catch { /* ignore */ }
}
