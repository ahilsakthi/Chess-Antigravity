// TRAINING workstream — Mistake Journal → SRS (FR-COACH-04/05, FR-TAC-06, D-03, D-15).
// Every Inaccuracy, Mistake and Blunder (ΔW >= 7%, fixed — not a setting) becomes a review puzzle.
// Clean solve: consecutive_clean_solves + 1 and the interval grows; wrong: reset to 0, interval 1 day.
// Mastered (retired) at 3 consecutive clean solves; the DB CHECK forbids is_mastered with < 3 clean solves.
import type { Db, IdSource, TimeSource } from '../shared/platform';
import type { Color, MistakeTier, Phase } from '../shared/types';
import { addDays, parseJson } from './calibration';

export const JOURNAL_TIERS: readonly MistakeTier[] = ['INACCURACY', 'MISTAKE', 'BLUNDER'];
/** D-15 / BRD §3.1: the single ΔW trigger used everywhere. Fixed, deliberately not configurable. */
export const JOURNAL_THRESHOLD_DW = 7;
export const GRADUATION_SOLVES = 3; // D-03
/** PROPOSED growing intervals, indexed by consecutive clean solves after the update (1 -> 3 d, 2 -> 7 d). */
export const JOURNAL_INTERVALS_DAYS = [1, 3, 7, 14] as const;

export function isJournalTier(tier: MistakeTier): boolean { return JOURNAL_TIERS.includes(tier); }

/** Eligibility: tier must be Inaccuracy/Mistake/Blunder; when ΔW is known it must also be >= 7. */
export function shouldJournal(input: { tier: MistakeTier; winProbDrop?: number | null }): boolean {
  if (!isJournalTier(input.tier)) return false;
  if (input.winProbDrop != null && input.winProbDrop < JOURNAL_THRESHOLD_DW && input.tier !== 'BLUNDER') return false;
  return true;
}

export function nextIntervalDays(consecutiveAfter: number): number {
  return JOURNAL_INTERVALS_DAYS[Math.min(consecutiveAfter, JOURNAL_INTERVALS_DAYS.length - 1)]!;
}

/** Clean = first submitted move equals the best move and every further submitted ply matches the best line. */
export function isCleanSolve(bestLine: string[], submitted: string[]): boolean {
  if (!bestLine.length || !submitted.length) return false;
  const n = Math.min(bestLine.length, submitted.length);
  for (let i = 0; i < n; i++) if (bestLine[i] !== submitted[i]) return false;
  return true;
}

export interface JournalRow {
  id: string; source_game_move_id: string | null; fen: string; player_color: Color; mistake_tier: 'INACCURACY' | 'MISTAKE' | 'BLUNDER';
  best_line_uci: string; mistake_tags: string; phase: Phase | null; autopsy_id: string | null; consecutive_clean_solves: number;
  srs_interval_days: number; srs_next_review_at: string; is_mastered: number; created_at: string;
}

export interface CreateJournalInput {
  sourceGameMoveId?: string | null; fen: string; playerColor: Color; tier: MistakeTier; winProbDrop?: number | null;
  bestLineUci: string[]; tags?: string[]; phase?: Phase | null; autopsyId?: string | null;
}

/** Creates a journal item, or returns null when the move is not journal-worthy. Idempotent per source move. */
export async function createFromMove(db: Db, ids: IdSource, time: TimeSource, input: CreateJournalInput): Promise<string | null> {
  if (!shouldJournal(input)) return null;
  if (!input.bestLineUci.length) throw new Error('Journal item needs a best line');
  if (input.sourceGameMoveId) {
    const ex = await db.get<{ id: string }>('SELECT id FROM mistake_journal WHERE source_game_move_id = ?', [input.sourceGameMoveId]);
    if (ex) return ex.id;
  }
  const id = ids.newId();
  const now = time.nowIso();
  await db.run(
    `INSERT INTO mistake_journal (id, source_game_move_id, fen, player_color, mistake_tier, best_line_uci, mistake_tags, phase, autopsy_id, srs_next_review_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, input.sourceGameMoveId ?? null, input.fen, input.playerColor, input.tier, JSON.stringify(input.bestLineUci),
      JSON.stringify(input.tags ?? []), input.phase ?? null, input.autopsyId ?? null, now, now]);
  return id;
}

/** Journals every eligible move the player made in an analysed game (best line = best_move_uci). */
export async function createFromGame(db: Db, ids: IdSource, time: TimeSource, gameId: string): Promise<string[]> {
  const rows = await db.all<{ id: string; fen_before: string; side: Color; mistake_tier: MistakeTier; win_prob_drop: number | null; best_move_uci: string | null; phase: Phase | null; autopsy_id: string | null; motifs: string | null }>(
    `SELECT m.id, m.fen_before, m.side, m.mistake_tier, m.win_prob_drop, m.best_move_uci, m.phase, a.id AS autopsy_id, a.tactical_motifs AS motifs
     FROM game_moves m JOIN games g ON g.id = m.game_id LEFT JOIN coaching_autopsies a ON a.game_move_id = m.id
     WHERE m.game_id = ? AND m.side = g.player_color AND m.mistake_tier IN ('INACCURACY','MISTAKE','BLUNDER') AND m.best_move_uci IS NOT NULL
     ORDER BY m.ply`, [gameId]);
  const out: string[] = [];
  for (const r of rows) {
    const id = await createFromMove(db, ids, time, {
      sourceGameMoveId: r.id, fen: r.fen_before, playerColor: r.side, tier: r.mistake_tier, winProbDrop: r.win_prob_drop,
      bestLineUci: [r.best_move_uci!], tags: parseJson<string[]>(r.motifs, []), phase: r.phase, autopsyId: r.autopsy_id,
    });
    if (id) out.push(id);
  }
  return out;
}

export async function due(db: Db, time: TimeSource, limit = 20): Promise<JournalRow[]> {
  return db.all<JournalRow>(
    'SELECT * FROM mistake_journal WHERE is_mastered = 0 AND srs_next_review_at <= ? ORDER BY srs_next_review_at, created_at LIMIT ?',
    [time.nowIso(), limit]);
}

export interface JournalSubmitResult { attemptId: string; clean: boolean; consecutiveCleanSolves: number; mastered: boolean; intervalDays: number; nextReviewAt: string; bestLineUci: string[] }

export async function submit(db: Db, ids: IdSource, time: TimeSource, journalId: string, moves: string[], timeSpentMs = 0): Promise<JournalSubmitResult> {
  const row = await db.get<JournalRow>('SELECT * FROM mistake_journal WHERE id = ?', [journalId]);
  if (!row) throw new Error(`Unknown journal item ${journalId}`);
  if (row.is_mastered) throw new Error('Journal item already mastered');
  const best = parseJson<string[]>(row.best_line_uci, []);
  const clean = isCleanSolve(best, moves);
  const consecutive = clean ? row.consecutive_clean_solves + 1 : 0;
  const mastered = consecutive >= GRADUATION_SOLVES;
  const interval = clean ? nextIntervalDays(consecutive) : 1;
  const now = time.nowIso();
  const next = addDays(now, interval);
  const attemptId = ids.newId();
  await db.transaction(async () => {
    await db.run('INSERT INTO journal_attempts (id, journal_id, submitted_moves, is_clean, time_spent_ms, attempted_at) VALUES (?, ?, ?, ?, ?, ?)',
      [attemptId, journalId, JSON.stringify(moves), clean ? 1 : 0, timeSpentMs, now]);
    await db.run('UPDATE mistake_journal SET consecutive_clean_solves = ?, srs_interval_days = ?, srs_next_review_at = ?, is_mastered = ? WHERE id = ?',
      [consecutive, interval, next, mastered ? 1 : 0, journalId]);
  });
  return { attemptId, clean, consecutiveCleanSolves: consecutive, mastered, intervalDays: interval, nextReviewAt: next, bestLineUci: best };
}
