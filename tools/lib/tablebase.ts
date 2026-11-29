// Lichess Syzygy tablebase prober for build tools (BRD §5.2: GET https://tablebase.lichess.ovh/standard?fen=...).
// The HttpClient is injectable: tests use a mock; CI uses the fetch client; local sandbox runs report SKIPPED_OFFLINE.
import type { HttpClient } from '../../app/src/shared/platform.ts';
import { normalizeFen, pieceCount, positionFromFen, hasCastlingRights } from './chess.ts';

export const TABLEBASE_URL = 'https://tablebase.lichess.ovh/standard';

/** Results a content author may claim, from the SIDE TO MOVE's perspective. */
export type TbExpected = 'WIN' | 'DRAW' | 'LOSS' | 'CURSED_WIN' | 'BLESSED_LOSS';

export interface TbMove { uci: string; san: string; category: string; dtz: number | null }
export interface TbOk {
  status: 'OK';
  fen_normalized: string;
  category: string;
  /** -2 loss, -1 blessed loss, 0 draw, 1 cursed win, 2 win (side to move). null when ambiguous/unknown. */
  wdl: number | null;
  dtz: number | null;
  moves: TbMove[];
}
export interface TbUnavailable { status: 'SKIPPED_OFFLINE'; reason: string }
export type TbProbe = TbOk | TbUnavailable;

const CATEGORY_WDL: Record<string, number> = {
  win: 2, 'syzygy-win': 2, 'cursed-win': 1, draw: 0, 'blessed-loss': -1, loss: -2, 'syzygy-loss': -2,
};
const EXPECTED_WDL: Record<TbExpected, number> = { WIN: 2, CURSED_WIN: 1, DRAW: 0, BLESSED_LOSS: -1, LOSS: -2 };

export function categoryToWdl(category: string): number | null {
  return category in CATEGORY_WDL ? CATEGORY_WDL[category]! : null;
}
export function expectedToWdl(e: TbExpected): number { return EXPECTED_WDL[e]; }

/** Can this position be probed (≤ 7 pieces, no castling rights)? */
export function tablebaseEligible(fen: string): boolean {
  const pos = positionFromFen(fen);
  return pieceCount(pos) <= 7 && !hasCastlingRights(pos);
}

export interface ProberOptions {
  /** Pause between requests (ms). Lichess asks for one request at a time. */
  delayMs?: number;
  /** Wait after a 429 before the single retry (ms). Lichess recommends a full minute. */
  retryAfter429Ms?: number;
  timeoutMs?: number;
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
}

export interface TablebaseProber {
  probe(fen: string): Promise<TbProbe>;
  /** True once a network-level failure has been seen; later probes short-circuit to SKIPPED_OFFLINE. */
  readonly offline: boolean;
}

const stripUrls = (m: string) => m.replace(/\s*\(?https?:\/\/[^\s)]*\)?/g, '').trim() || 'network error';
const noNetwork = (err: string, fenN: string) => `network unavailable (${stripUrls(err)}); no tablebase result for ${fenN}`;

export function createTablebaseProber(http: HttpClient, opts: ProberOptions = {}): TablebaseProber {
  const delayMs = opts.delayMs ?? 0;
  const retry429 = opts.retryAfter429Ms ?? 60000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const base = opts.baseUrl ?? TABLEBASE_URL;
  const cache = new Map<string, TbProbe>();
  let offline: string | null = null;
  let first = true;

  async function fetchOnce(fenN: string): Promise<TbProbe> {
    if (!first && delayMs > 0) await sleep(delayMs);
    first = false;
    const url = `${base}?fen=${encodeURIComponent(fenN)}`;
    let res;
    try {
      res = await http.request({ method: 'GET', url, timeoutMs: opts.timeoutMs ?? 10000 });
      if (res.status === 429) {
        await sleep(retry429);
        res = await http.request({ method: 'GET', url, timeoutMs: opts.timeoutMs ?? 10000 });
      }
    } catch (e) {
      offline = (e as Error).message || 'network error';
      return { status: 'SKIPPED_OFFLINE', reason: noNetwork(offline, fenN) };
    }
    if (res.status !== 200) return { status: 'SKIPPED_OFFLINE', reason: `HTTP ${res.status} from tablebase` };
    let j: { category?: string; dtz?: number | null; moves?: Array<{ uci: string; san: string; category: string; dtz?: number | null }> };
    try { j = JSON.parse(res.body); } catch { return { status: 'SKIPPED_OFFLINE', reason: 'unparseable tablebase response' }; }
    const category = j.category ?? 'unknown';
    return {
      status: 'OK',
      fen_normalized: fenN,
      category,
      wdl: categoryToWdl(category),
      dtz: j.dtz ?? null,
      moves: (j.moves ?? []).map((m) => ({ uci: m.uci, san: m.san, category: m.category, dtz: m.dtz ?? null })),
    };
  }

  return {
    get offline() { return offline !== null; },
    async probe(fen: string) {
      const fenN = normalizeFen(fen);
      // L-8: the first failure's message embeds ITS request URL; every later position used to inherit it. Reasons now
      // never contain URLs and always name the position they belong to, so notes are also independent of which
      // parallel verifier job happened to probe first (deterministic reports, C-2).
      if (offline !== null) return { status: 'SKIPPED_OFFLINE', reason: noNetwork(offline, fenN) };
      const hit = cache.get(fenN);
      if (hit) return hit;
      const r = await fetchOnce(fenN);
      if (r.status === 'OK') cache.set(fenN, r);
      return r;
    },
  };
}

/**
 * Moves that keep the side to move's tablebase result (e.g. a winning move from a won position).
 * Move categories in the API are from the OPPONENT's perspective after the move.
 */
export function resultPreservingMoves(p: TbOk): TbMove[] {
  if (p.wdl === null) return [];
  return p.moves.filter((m) => { const w = categoryToWdl(m.category); return w !== null && -w === p.wdl; });
}
