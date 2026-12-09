import type { Db, IdSource, TimeSource } from '../../src/shared/platform';

export class FakeTime implements TimeSource {
  constructor(public ms = Date.parse('2026-12-01T10:00:00.000Z')) {}
  nowMs() { return this.ms; }
  nowIso() { return new Date(this.ms).toISOString(); }
  advanceHours(h: number) { this.ms += h * 3_600_000; }
  advanceDays(d: number) { this.ms += d * 86_400_000; }
  set(iso: string) { this.ms = Date.parse(iso); }
}

export function seqIds(prefix = 'id'): IdSource {
  let n = 0;
  return { newId: () => `${prefix}-${String(++n).padStart(6, '0')}` };
}

/** Scholar's-mate style puzzle: setup Black ...Nf6??, solution Qxf7#. */
export const MATE_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
export const MATE_MOVES = ['g8f6', 'h5f7'];

export async function insertPuzzle(db: Db, p: { id: string; rating: number; themes?: string[]; fen?: string; moves?: string[] }): Promise<void> {
  const themes = p.themes ?? ['mateIn1'];
  await db.run(
    'INSERT INTO puzzles (puzzle_id, fen, moves_uci, rating, rating_deviation, popularity, nb_plays, themes) VALUES (?, ?, ?, ?, 80, 90, 1000, ?)',
    [p.id, p.fen ?? MATE_FEN, JSON.stringify(p.moves ?? MATE_MOVES), p.rating, JSON.stringify(themes)]);
  for (const t of themes) await db.run('INSERT INTO puzzle_themes (puzzle_id, theme) VALUES (?, ?)', [p.id, t]);
}

export async function insertPuzzles(db: Db, n: number, opts: { from?: number; rating?: (i: number) => number; themes?: (i: number) => string[]; prefix?: string } = {}): Promise<string[]> {
  const ids: string[] = [];
  await db.transaction(async () => {
    for (let i = 0; i < n; i++) {
      const id = `${opts.prefix ?? 'p'}${String((opts.from ?? 0) + i).padStart(5, '0')}`;
      await insertPuzzle(db, { id, rating: opts.rating ? opts.rating(i) : 1600, themes: opts.themes ? opts.themes(i) : ['mateIn1'] });
      ids.push(id);
    }
  });
  return ids;
}

/** Minimal completed game row (for debrief / calibration / KPI tests). */
export async function insertGame(db: Db, g: {
  id: string; playerColor?: 'WHITE' | 'BLACK'; result?: string; source?: string; cap?: number | null; opponentRating?: number | null;
  completedAt: string; initialSec?: number; openingAcpl?: number | null; middlegameAcpl?: number | null; middlegameBlunders?: number | null;
  eval15?: number | null; clock15?: number | null;
}): Promise<void> {
  await db.run(
    `INSERT INTO games (id, source, player_color, opponent_name, opponent_rating, engine_strength_cap, time_control_initial_sec, time_control_increment_sec,
       current_fen, white_clock_ms, black_clock_ms, status, result, opening_acpl, middlegame_acpl, middlegame_blunders, eval_at_move_15, clock_reserve_pct_move_15,
       started_at, completed_at, analysis_status)
     VALUES (?, ?, ?, 'Opp', ?, ?, ?, 10, 'x', 0, 0, 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, 'DONE')`,
    [g.id, g.source ?? 'IN_APP_SPARRING', g.playerColor ?? 'WHITE', g.opponentRating ?? null, g.cap ?? null, g.initialSec ?? 900, g.result ?? '1/2-1/2',
      g.openingAcpl ?? null, g.middlegameAcpl ?? null, g.middlegameBlunders ?? null, g.eval15 ?? null, g.clock15 ?? null, g.completedAt, g.completedAt]);
}

/** A finished standard Sparring game against the ladder engine with `playerMoves` moves by the player (for the D-29 assessment rule). */
export async function insertSparringGame(db: Db, g: {
  id: string; at: string; result: string; cap?: number | null; playerColor?: 'WHITE' | 'BLACK'; playerMoves?: number; termination?: string;
  source?: string; profile?: string; startingFen?: string;
}): Promise<void> {
  const color = g.playerColor ?? 'WHITE';
  await db.run(
    `INSERT INTO games (id, source, engine_profile, player_color, opponent_name, engine_strength_cap, time_control_initial_sec, time_control_increment_sec,
       starting_fen, current_fen, white_clock_ms, black_clock_ms, status, result, termination_reason, started_at, completed_at, analysis_status)
     VALUES (?, ?, ?, ?, 'Opp', ?, 900, 10, ?, 'x', 0, 0, 'COMPLETED', ?, ?, ?, ?, 'DONE')`,
    [g.id, g.source ?? 'IN_APP_SPARRING', g.profile ?? 'LADDER_CLUB_PLUS', color, g.cap === undefined ? 2100 : g.cap,
      g.startingFen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', g.result, g.termination ?? 'RESIGNATION', g.at, g.at]);
  const n = g.playerMoves ?? 12;
  const plies = color === 'WHITE' ? Math.max(0, 2 * n - 1) : 2 * n; // exactly n of them are the player's
  for (let i = 0; i < plies; i++) {
    await db.run('INSERT INTO game_moves (id, game_id, ply, side, fen_before, fen_after, uci, san) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [`${g.id}-m${i}`, g.id, i + 1, i % 2 === 0 ? 'WHITE' : 'BLACK', 'f', 'f', 'a1a2', 'Ra2']);
  }
}
