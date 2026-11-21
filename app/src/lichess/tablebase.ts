// Lichess tablebase (FR-LICH-04, §3.9): ≤ 7 pieces, no castling rights. Live-game probes are
// interactive: front of the queue, 1.5 s max, never block — on timeout/429/offline return null and
// the engine plays from its own search.
import type { TablebasePort, TablebaseResult } from '../shared/ports';
import type { Db, TimeSource } from '../shared/platform';
import { systemTime } from '../shared/platform';
import { TABLEBASE_HOST, normalizeFen, withQuery } from './common';
import type { LichessQueue, Scheduler } from './queue';
import { systemScheduler } from './queue';

export const TABLEBASE_URL = `${TABLEBASE_HOST}/standard`;
export const INTERACTIVE_TABLEBASE_TIMEOUT_MS = 1500;
export const MAX_TABLEBASE_PIECES = 7;

const CATEGORY_TO_WDL: Record<string, number> = {
  win: 2, 'syzygy-win': 2, 'maybe-win': 1, 'cursed-win': 1,
  draw: 0,
  'blessed-loss': -1, 'maybe-loss': -1, loss: -2, 'syzygy-loss': -2,
};
const WDL_TO_CATEGORY: Record<number, string> = { 2: 'win', 1: 'cursed-win', 0: 'draw', [-1]: 'blessed-loss', [-2]: 'loss' };

/** True when the position is in tablebase scope: ≤ 7 pieces and no castling rights. */
export function tablebaseEligible(fen: string): boolean {
  const [board = '', , castling = '-'] = fen.trim().split(/\s+/);
  if (castling !== '-') return false;
  const pieces = (board.match(/[pnbrqkPNBRQK]/g) ?? []).length;
  return pieces >= 2 && pieces <= MAX_TABLEBASE_PIECES;
}

interface RawTablebase {
  category: string; dtz?: number | null; dtm?: number | null;
  moves?: Array<{ uci: string; san?: string; category: string; dtz?: number | null }>;
}

/** Maps the Lichess response to the port result. Move categories are from the opponent's view after the move. */
export function toTablebaseResult(raw: RawTablebase): TablebaseResult | null {
  const wdl = CATEGORY_TO_WDL[raw.category];
  if (wdl === undefined) return null; // 'unknown' etc.
  const moves = raw.moves ?? [];
  const bestCat = moves[0]?.category;
  const bestMoves = moves.filter((m) => m.category === bestCat).map((m) => m.uci);
  return { wdl, dtz: raw.dtz ?? null, bestMoves, category: raw.category };
}

export interface LichessTablebaseDeps {
  queue: LichessQueue;
  db: Db;
  time?: TimeSource;
  scheduler?: Scheduler;
  interactiveTimeoutMs?: number;
}

export class LichessTablebase implements TablebasePort {
  private readonly time: TimeSource;
  private readonly scheduler: Scheduler;
  constructor(private readonly deps: LichessTablebaseDeps) {
    this.time = deps.time ?? systemTime;
    this.scheduler = deps.scheduler ?? systemScheduler;
  }

  async probe(fen: string, opts: { interactive?: boolean } = {}): Promise<TablebaseResult | null> {
    if (!tablebaseEligible(fen)) return null;
    const key = normalizeFen(fen);
    const cached = await this.deps.db.get<{ wdl: number; dtz: number | null; best_moves: string }>(
      'SELECT wdl, dtz, best_moves FROM tablebase_verified WHERE fen_normalized = ?', [key]);
    if (cached) {
      return { wdl: cached.wdl, dtz: cached.dtz, bestMoves: JSON.parse(cached.best_moves) as string[], category: WDL_TO_CATEGORY[cached.wdl] ?? 'unknown' };
    }
    const req = { method: 'GET' as const, url: withQuery(TABLEBASE_URL, { fen }), headers: { Accept: 'application/json' } };
    let res;
    if (opts.interactive) {
      const ms = this.deps.interactiveTimeoutMs ?? INTERACTIVE_TABLEBASE_TIMEOUT_MS;
      let timer: unknown;
      const timeout = new Promise<null>((resolve) => { timer = this.scheduler.setTimeout(() => resolve(null), ms); });
      res = await Promise.race([this.deps.queue.trySend(req, { priority: 'INTERACTIVE', timeoutMs: ms }), timeout]);
      this.scheduler.clearTimeout(timer);
    } else {
      try { res = await this.deps.queue.send(req, { priority: 'BACKGROUND' }); } catch { return null; }
    }
    if (!res || res.status !== 200) return null;
    const result = toTablebaseResult(JSON.parse(res.body) as RawTablebase);
    if (!result) return null;
    if (result.category.startsWith('maybe-')) return result; // DTZ-rounding uncertain: don't persist as verified
    await this.deps.db.run(
      `INSERT INTO tablebase_verified (fen_normalized, wdl, dtz, best_moves, verified_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(fen_normalized) DO NOTHING`,
      [key, result.wdl, result.dtz, JSON.stringify(result.bestMoves), this.time.nowIso()],
    );
    return result;
  }
}
