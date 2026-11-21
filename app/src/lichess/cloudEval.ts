// Lichess Cloud Eval (FR-LICH-03): GET /api/cloud-eval?fen=…&multiPv=5. 404 → null (caller falls
// back to the on-device engine). Results cached in fen_eval_cache with source LICHESS_CLOUD.
import type { AnalysisResult, PvLine } from '../shared/types';
import type { Db, TimeSource } from '../shared/platform';
import { systemTime } from '../shared/platform';
import { LICHESS_HOST, normalizeFen, withQuery } from './common';
import type { LichessQueue } from './queue';

export const CLOUD_EVAL_URL = `${LICHESS_HOST}/api/cloud-eval`;
/** EngineImpl has no LICHESS_CLOUD member (shared type); results carry this engineVersion + `source`. */
export const CLOUD_ENGINE_VERSION = 'lichess-cloud';

export type CloudEvalResult = AnalysisResult & { source: 'LICHESS_CLOUD'; knodes?: number };

interface RawCloudEval {
  fen?: string; knodes?: number; depth: number;
  pvs: Array<{ moves: string; cp?: number; mate?: number }>;
}

export interface LichessCloudEvalDeps {
  queue: LichessQueue;
  db: Db;
  time?: TimeSource;
  /** How long a 404 ("not in cloud") is remembered in memory to save rate limit. */
  missTtlMs?: number;
}

/**
 * Lichess cloud evals are reported from WHITE's point of view (verify in CI); PvLine wants the
 * side to move's point of view, so Black-to-move values are negated.
 */
export function cloudEvalToLines(raw: RawCloudEval, fen: string): PvLine[] {
  const blackToMove = normalizeFen(fen).split(' ')[1] === 'b';
  const sign = blackToMove ? -1 : 1;
  return raw.pvs.map((pv, i) => ({
    moves: pv.moves.trim().split(/\s+/).filter(Boolean),
    cp: typeof pv.cp === 'number' ? sign * pv.cp : null,
    mate: typeof pv.mate === 'number' ? sign * pv.mate : null,
    depth: raw.depth,
    multipv: i + 1,
  }));
}

export class LichessCloudEval {
  private readonly time: TimeSource;
  private readonly misses = new Map<string, number>();
  constructor(private readonly deps: LichessCloudEvalDeps) { this.time = deps.time ?? systemTime; }

  async evaluate(fen: string, opts: { multiPv?: number; interactive?: boolean; timeoutMs?: number } = {}): Promise<CloudEvalResult | null> {
    const multiPv = opts.multiPv ?? 5;
    const key = normalizeFen(fen);
    const cached = await this.deps.db.get<{ depth: number; multipv_json: string }>(
      "SELECT depth, multipv_json FROM fen_eval_cache WHERE fen_normalized = ? AND source = 'LICHESS_CLOUD'", [key]);
    if (cached) {
      const lines = JSON.parse(cached.multipv_json) as PvLine[];
      if (lines.length > 0) return this.result(fen, lines.slice(0, multiPv), cached.depth);
    }
    const missAt = this.misses.get(key);
    if (missAt !== undefined && this.time.nowMs() - missAt < (this.deps.missTtlMs ?? 3600_000)) return null;

    const req = { method: 'GET' as const, url: withQuery(CLOUD_EVAL_URL, { fen, multiPv }), headers: { Accept: 'application/json' } };
    let res;
    try {
      res = opts.interactive
        ? await this.deps.queue.trySend(req, { priority: 'INTERACTIVE', timeoutMs: opts.timeoutMs ?? 3_000 })
        : await this.deps.queue.send(req, { priority: 'BACKGROUND', timeoutMs: opts.timeoutMs });
    } catch {
      return null;
    }
    if (!res) return null;
    if (res.status === 404) { this.misses.set(key, this.time.nowMs()); return null; }
    if (res.status !== 200) return null;
    const raw = JSON.parse(res.body) as RawCloudEval;
    if (!Array.isArray(raw.pvs) || raw.pvs.length === 0) return null;
    const lines = cloudEvalToLines(raw, fen);
    // One row per FEN is shared with the on-device engine: never replace a deeper eval.
    await this.deps.db.run(
      `INSERT INTO fen_eval_cache (fen_normalized, source, engine_version, depth, multipv_json, updated_at)
       VALUES (?, 'LICHESS_CLOUD', ?, ?, ?, ?)
       ON CONFLICT(fen_normalized) DO UPDATE SET source = excluded.source, engine_version = excluded.engine_version,
         depth = excluded.depth, multipv_json = excluded.multipv_json, complexity_index = NULL, updated_at = excluded.updated_at
       WHERE excluded.depth >= fen_eval_cache.depth`,
      [key, CLOUD_ENGINE_VERSION, raw.depth, JSON.stringify(lines), this.time.nowIso()],
    );
    return { ...this.result(fen, lines, raw.depth), knodes: raw.knodes };
  }

  private result(fen: string, lines: PvLine[], depth: number): CloudEvalResult {
    return { fen, lines, depth, engine: 'STOCKFISH_WASM', engineVersion: CLOUD_ENGINE_VERSION, source: 'LICHESS_CLOUD' };
  }
}
