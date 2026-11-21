// Opening Explorer (FR-LICH-04, FR-OPEN-05, D-11, Invariant 4): explorer.lichess.org requires the
// player's OAuth bearer token. Cached in explorer_cache: 24 h masters, 6 h lichess/player.
import type { ExplorerMove, ExplorerPort, ExplorerResult } from '../shared/ports';
import type { Db, TimeSource } from '../shared/platform';
import { systemTime } from '../shared/platform';
import { EXPLORER_HOST, bearer, isoPlusMs, normalizeFen, withQuery } from './common';
import type { LichessQueue } from './queue';

export type ExplorerDb = 'masters' | 'lichess' | 'player';
export interface ExplorerOpts {
  ratings?: number[];
  speeds?: string[];
  player?: string;
  color?: 'white' | 'black';
  /** User is looking at the board right now: front of queue, never waits on a 429 pause. */
  interactive?: boolean;
}

export const EXPLORER_TTL_MS: Record<ExplorerDb, number> = {
  masters: 24 * 3600_000,
  lichess: 6 * 3600_000,
  player: 6 * 3600_000,
};

export interface LichessExplorerDeps {
  queue: LichessQueue;
  db: Db;
  getToken: () => Promise<string | null>;
  time?: TimeSource;
  interactiveTimeoutMs?: number;
}

interface RawExplorer {
  white?: number; draws?: number; black?: number;
  moves?: Array<{ uci: string; san: string; white?: number; draws?: number; black?: number }>;
}

export function explorerCacheKey(db: ExplorerDb, fen: string, o: ExplorerOpts = {}): string {
  return [
    db, normalizeFen(fen),
    [...(o.ratings ?? [])].sort((a, b) => a - b).join(','),
    [...(o.speeds ?? [])].sort().join(','),
    (o.player ?? '').toLowerCase(), o.color ?? '',
  ].join('|');
}

export function explorerUrl(db: ExplorerDb, fen: string, o: ExplorerOpts = {}): string {
  return withQuery(`${EXPLORER_HOST}/${db}`, {
    variant: db === 'masters' ? undefined : 'standard',
    fen,
    ratings: db === 'lichess' && o.ratings?.length ? o.ratings.join(',') : undefined,
    speeds: db !== 'masters' && o.speeds?.length ? o.speeds.join(',') : undefined,
    player: db === 'player' ? o.player : undefined,
    color: db === 'player' ? o.color : undefined,
  });
}

function toResult(raw: RawExplorer, fromCache: boolean): ExplorerResult {
  const moves: ExplorerMove[] = (raw.moves ?? []).map((m) => ({
    uci: m.uci, san: m.san, white: m.white ?? 0, draws: m.draws ?? 0, black: m.black ?? 0,
  }));
  return { moves, white: raw.white ?? 0, draws: raw.draws ?? 0, black: raw.black ?? 0, fromCache };
}

/** The player DB streams NDJSON progress lines; the last complete line is the final answer. */
function parseExplorerBody(body: string): RawExplorer | null {
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]!) as RawExplorer; } catch { /* partial line */ }
  }
  return null;
}

export class LichessExplorer implements ExplorerPort {
  private readonly time: TimeSource;
  constructor(private readonly deps: LichessExplorerDeps) { this.time = deps.time ?? systemTime; }

  async lookup(db: ExplorerDb, fen: string, opts: ExplorerOpts = {}): Promise<ExplorerResult | null> {
    if (db === 'player' && (!opts.player || !opts.color)) return null;
    const key = explorerCacheKey(db, fen, opts);
    const cached = await this.deps.db.get<{ response_json: string; expires_at: string }>(
      'SELECT response_json, expires_at FROM explorer_cache WHERE cache_key = ?', [key]);
    const now = this.time.nowMs();
    if (cached && Date.parse(cached.expires_at) > now) return toResult(JSON.parse(cached.response_json) as RawExplorer, true);
    const stale = cached ? toResult(JSON.parse(cached.response_json) as RawExplorer, true) : null;

    const token = await this.deps.getToken();
    if (!token) return stale; // D-11: no anonymous Explorer calls

    const req = { method: 'GET' as const, url: explorerUrl(db, fen, opts), headers: { ...bearer(token), Accept: 'application/json' } };
    let res;
    try {
      res = opts.interactive
        ? await this.deps.queue.trySend(req, { priority: 'INTERACTIVE', timeoutMs: this.deps.interactiveTimeoutMs ?? 5_000 })
        : await this.deps.queue.send(req, { priority: 'BACKGROUND' });
    } catch {
      return stale;
    }
    if (!res || res.status !== 200) return stale;
    const raw = parseExplorerBody(res.body);
    if (!raw) return stale;
    const json = JSON.stringify(raw);
    await this.deps.db.run(
      `INSERT INTO explorer_cache (cache_key, db, response_json, fetched_at, expires_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET response_json = excluded.response_json, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
      [key, db, json, new Date(now).toISOString(), isoPlusMs(now, EXPLORER_TTL_MS[db])],
    );
    return toResult(raw, false);
  }
}
