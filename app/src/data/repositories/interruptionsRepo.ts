import type { Db } from '../../shared/platform';
import { strOrNull } from './json';

export type InterruptionReason = 'BACKGROUNDED' | 'APP_KILLED' | 'CRASH' | 'SCREEN_OFF';

export interface InterruptionRecord {
  id: string;
  gameId: string;
  pausedAt: string;
  resumedAt: string | null;
  reason: InterruptionReason;
}

type Row = Record<string, unknown>;
const map = (r: Row): InterruptionRecord => ({
  id: String(r.id),
  gameId: String(r.game_id),
  pausedAt: String(r.paused_at),
  resumedAt: strOrNull(r.resumed_at),
  reason: r.reason as InterruptionReason,
});

/** D-17: every pause of a live game is logged here. */
export class InterruptionsRepo {
  constructor(private readonly db: Db) {}

  async open(id: string, gameId: string, pausedAt: string, reason: InterruptionReason): Promise<void> {
    await this.db.run('INSERT INTO game_interruptions (id, game_id, paused_at, reason) VALUES (?,?,?,?)', [id, gameId, pausedAt, reason]);
  }

  async getOpen(gameId: string): Promise<InterruptionRecord | null> {
    const r = await this.db.get<Row>(
      'SELECT * FROM game_interruptions WHERE game_id = ? AND resumed_at IS NULL ORDER BY paused_at DESC LIMIT 1', [gameId]);
    return r ? map(r) : null;
  }

  /** Closes every open interruption of the game; returns how many were closed. */
  async closeOpen(gameId: string, resumedAt: string): Promise<number> {
    const r = await this.db.run('UPDATE game_interruptions SET resumed_at = ? WHERE game_id = ? AND resumed_at IS NULL', [resumedAt, gameId]);
    return r.changes;
  }

  async listByGame(gameId: string): Promise<InterruptionRecord[]> {
    const rows = await this.db.all<Row>('SELECT * FROM game_interruptions WHERE game_id = ? ORDER BY paused_at ASC, id ASC', [gameId]);
    return rows.map(map);
  }
}
