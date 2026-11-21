// TRAINING workstream — player profile, settings, audit helpers and calibration (BRD §3.8, FR-PLAY-03,
// §5.1 calibration.*). This module imports no other training module so the rest can depend on it.
//
// PROPOSED defaults (BRD marks all calibration counts as proposed/configurable):
//   - protocol: 4 assessment games at 15+10, 30-puzzle adaptive test, 20 recall positions per active arsenal.
//   - game-based rating: maximum-likelihood Elo performance with a prior of PRIOR_GAMES virtual draws against
//     the seed rating (see estimateRatingFromGames).
//   - puzzle test: Elo staircase starting at the seed rating, K = max(16, 64 / 2^floor(i/10)).
import type { Db, IdSource, TimeSource } from '../shared/platform';

// ------------------------------------------------------------------ shared training helpers
export type ArsenalType = 'CLASSICAL_PRIMARY' | 'BULLETPROOF_SOLID' | 'SHARP_MUST_WIN' | 'SURPRISE_SIDELINE';
export const ARSENAL_TYPES: readonly ArsenalType[] = ['CLASSICAL_PRIMARY', 'BULLETPROOF_SOLID', 'SHARP_MUST_WIN', 'SURPRISE_SIDELINE'];

/** PROPOSED default arsenal weights (BRD §3.6). Overridden by player_profile.settings.arsenal_weights. */
export const DEFAULT_ARSENAL_WEIGHTS: Record<ArsenalType, number> = {
  CLASSICAL_PRIMARY: 0.40, BULLETPROOF_SOLID: 0.25, SHARP_MUST_WIN: 0.20, SURPRISE_SIDELINE: 0.15,
};

export interface TournamentSetting { name: string; date: string /* YYYY-MM-DD */ }

export interface TrainingSettings {
  shock_injection_rate: number;           // 0..0.5 (FR-OPEN-04)
  arsenal_weights: Record<ArsenalType, number>;
  blind_submission_threshold: number;     // FR-TAC-04
  woodpecker_cooldown_hours: number;      // 48..72 (FR-TAC-03)
  daily_minutes: number;                  // OI-03 placeholder 60-90, PROPOSED 75
  tournament: TournamentSetting | null;   // FR-TOUR-04
}

export const DEFAULT_SETTINGS: TrainingSettings = {
  shock_injection_rate: 0.28,
  arsenal_weights: { ...DEFAULT_ARSENAL_WEIGHTS },
  blind_submission_threshold: 2200,
  woodpecker_cooldown_hours: 48,
  daily_minutes: 75,
  tournament: null,
};

export type Rng = () => number;
/** Deterministic PRNG for tests and reproducible sessions. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export function addMs(iso: string, ms: number): string { return new Date(Date.parse(iso) + ms).toISOString(); }
export function addDays(iso: string, days: number): string { return addMs(iso, days * DAY_MS); }
export function clamp(v: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, v)); }

export function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string') return fallback;
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

export async function audit(db: Db, ids: IdSource, time: TimeSource, event: string, detail: Record<string, unknown>): Promise<string> {
  const id = ids.newId();
  await db.run('INSERT INTO audit_log (id, event, detail, created_at) VALUES (?, ?, ?, ?)', [id, event, JSON.stringify(detail), time.nowIso()]);
  return id;
}

// ------------------------------------------------------------------ profile & settings
export interface PlayerProfileRow {
  id: number;
  display_name: string;
  reported_lichess_rapid: number | null;
  calibrated_rating: number | null;
  calibrated_puzzle_rating: number | null;
  phase_ratings: string;
  calibration_status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETE';
  baseline_started_at: string | null;
  settings: string;
}

export const SEED_LICHESS_RAPID = 1608; // D-01

export async function ensureProfile(db: Db, time: TimeSource, opts: { displayName?: string; reportedLichessRapid?: number } = {}): Promise<PlayerProfileRow> {
  const existing = await getProfile(db);
  if (existing) return existing;
  await db.run(
    'INSERT INTO player_profile (id, display_name, reported_lichess_rapid, created_at, updated_at) VALUES (1, ?, ?, ?, ?)',
    [opts.displayName ?? 'Player', opts.reportedLichessRapid ?? SEED_LICHESS_RAPID, time.nowIso(), time.nowIso()],
  );
  return (await getProfile(db))!;
}

export async function getProfile(db: Db): Promise<PlayerProfileRow | undefined> {
  return db.get<PlayerProfileRow>('SELECT * FROM player_profile WHERE id = 1');
}

/** Settings merged over DEFAULT_SETTINGS; works without a profile row. Values are clamped to spec ranges. */
export async function readSettings(db: Db): Promise<TrainingSettings> {
  const p = await getProfile(db);
  const raw = parseJson<Partial<TrainingSettings>>(p?.settings, {});
  const s: TrainingSettings = {
    ...DEFAULT_SETTINGS,
    ...raw,
    arsenal_weights: { ...DEFAULT_ARSENAL_WEIGHTS, ...(raw.arsenal_weights ?? {}) },
  };
  s.shock_injection_rate = clamp(Number(s.shock_injection_rate), 0, 0.5);
  s.woodpecker_cooldown_hours = clamp(Number(s.woodpecker_cooldown_hours), 48, 72);
  return s;
}

export async function updateSettings(db: Db, time: TimeSource, patch: Partial<TrainingSettings>): Promise<TrainingSettings> {
  await ensureProfile(db, time);
  const p = (await getProfile(db))!;
  const raw = parseJson<Record<string, unknown>>(p.settings, {});
  const next = { ...raw, ...patch };
  await db.run('UPDATE player_profile SET settings = ?, updated_at = ? WHERE id = 1', [JSON.stringify(next), time.nowIso()]);
  return readSettings(db);
}

/** Best current playing-strength estimate: calibrated rating, else reported seed, else 1608. */
export async function currentRating(db: Db): Promise<number> {
  const p = await getProfile(db);
  return p?.calibrated_rating ?? p?.reported_lichess_rapid ?? SEED_LICHESS_RAPID;
}
export async function currentPuzzleRating(db: Db): Promise<number> {
  const p = await getProfile(db);
  return p?.calibrated_puzzle_rating ?? p?.calibrated_rating ?? p?.reported_lichess_rapid ?? SEED_LICHESS_RAPID;
}

// ------------------------------------------------------------------ rating maths (pure)
/** Elo expected score of a player rated `r` against `opp`. */
export function eloExpected(r: number, opp: number): number { return 1 / (1 + Math.pow(10, (opp - r) / 400)); }

/** Plain Elo update. Used by the puzzle ladder (woodpecker.ts) and the calibration puzzle test. */
export function eloUpdate(rating: number, opponentRating: number, score: number, k: number): number {
  return Math.round(rating + k * (score - eloExpected(rating, opponentRating)));
}

export const PRIOR_GAMES = 2;
export interface AssessmentGameResult { opponentElo: number; score: 0 | 0.5 | 1 }

/**
 * Game-based rating estimate (documented formula, PROPOSED):
 * find R such that  sum_i E(R, opp_i) + P*E(R, seed) = sum_i s_i + P*0.5,
 * i.e. the maximum-likelihood Elo performance after adding P (=PRIOR_GAMES) virtual draws vs the seed rating.
 * The prior keeps all-win / all-loss results finite and pulls small samples toward the seed.
 * Solved by bisection on [100, 3500]; result rounded to an integer.
 */
export function estimateRatingFromGames(games: AssessmentGameResult[], seed: number, priorGames = PRIOR_GAMES): number {
  const opps = games.map((g) => g.opponentElo);
  const target = games.reduce((a, g) => a + g.score, 0) + priorGames * 0.5;
  const f = (r: number) => opps.reduce((a, o) => a + eloExpected(r, o), 0) + priorGames * eloExpected(r, seed) - target;
  if (games.length === 0 && priorGames === 0) return Math.round(seed);
  let lo = 100, hi = 3500;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid; else lo = mid;
  }
  return Math.round((lo + hi) / 2);
}

/** Next assessment-game engine cap: current estimate rounded to the nearest 50 (adaptive Sparring engine). */
export function nextAssessmentCap(games: AssessmentGameResult[], seed: number): number {
  return Math.round(estimateRatingFromGames(games, seed) / 50) * 50;
}

export interface PuzzleTestAnswer { puzzleId?: string; puzzleRating: number; correct: boolean; submittedMoves?: string[]; timeSpentMs?: number }

/** K-factor schedule for the adaptive puzzle test: 64 halving every 10 items, floor 16. */
export function puzzleTestK(index: number): number { return Math.max(16, 64 / Math.pow(2, Math.floor(index / 10))); }

/** Adaptive puzzle test (PROPOSED): Elo staircase from the seed; the next puzzle should be served at `estimate`. */
export function estimatePuzzleRating(answers: PuzzleTestAnswer[], seed: number): { rating: number; score: number; trajectory: number[] } {
  let r = seed;
  const trajectory: number[] = [];
  answers.forEach((a, i) => { r = eloUpdate(r, a.puzzleRating, a.correct ? 1 : 0, puzzleTestK(i)); trajectory.push(r); });
  const score = answers.length ? answers.filter((a) => a.correct).length / answers.length : 0;
  return { rating: r, score, trajectory };
}

// ------------------------------------------------------------------ protocol
export interface CalibrationProtocol {
  assessmentGames: number;
  timeControl: { initialSec: number; incrementSec: number };
  puzzleTestCount: number;
  openingRecallPerArsenal: number;
}
export const DEFAULT_PROTOCOL: CalibrationProtocol = {
  assessmentGames: 4, timeControl: { initialSec: 900, incrementSec: 10 }, puzzleTestCount: 30, openingRecallPerArsenal: 20,
};

export interface CalibrationRunRow {
  id: string; run_type: 'INITIAL' | 'MONTHLY'; assessment_game_ids: string; puzzle_test_score: number | null;
  opening_recall_pct: number | null; result_rating: number | null; result_puzzle_rating: number | null;
  module_levels: string; completed_at: string | null;
}

export interface ModuleLevels {
  sparringCap: number; tactics: number; middlegame: number; endgame: number;
  openingRecallPct: number | null; woodpeckerBand: [number, number];
}

/** Per-module starting difficulty (PROPOSED): engine cap = rating; Woodpecker band = puzzle rating ±150. */
export function moduleLevelsFor(rating: number, puzzleRating: number, openingRecallPct: number | null): ModuleLevels {
  return {
    sparringCap: Math.round(rating / 50) * 50,
    tactics: puzzleRating,
    middlegame: rating,
    endgame: rating,
    openingRecallPct,
    woodpeckerBand: [puzzleRating - 150, puzzleRating + 150],
  };
}

export async function startCalibration(db: Db, ids: IdSource, time: TimeSource, type: 'INITIAL' | 'MONTHLY'): Promise<string> {
  await ensureProfile(db, time);
  const id = ids.newId();
  await db.run('INSERT INTO calibration_runs (id, run_type) VALUES (?, ?)', [id, type]);
  if (type === 'INITIAL') await db.run("UPDATE player_profile SET calibration_status = 'IN_PROGRESS', updated_at = ? WHERE id = 1", [time.nowIso()]);
  return id;
}

async function getRun(db: Db, runId: string): Promise<CalibrationRunRow> {
  const run = await db.get<CalibrationRunRow>('SELECT * FROM calibration_runs WHERE id = ?', [runId]);
  if (!run) throw new Error(`Unknown calibration run ${runId}`);
  if (run.completed_at) throw new Error('Calibration run already completed');
  return run;
}

export async function recordAssessmentGame(db: Db, runId: string, gameId: string): Promise<void> {
  const run = await getRun(db, runId);
  const list = parseJson<string[]>(run.assessment_game_ids, []);
  if (!list.includes(gameId)) list.push(gameId);
  await db.run('UPDATE calibration_runs SET assessment_game_ids = ? WHERE id = ?', [JSON.stringify(list), runId]);
}

/** Stores the adaptive puzzle-test outcome; also logs puzzle_attempts (mode CALIBRATION) for puzzles present in the DB. */
export async function submitPuzzleTest(db: Db, ids: IdSource, time: TimeSource, runId: string, answers: PuzzleTestAnswer[]): Promise<{ rating: number; score: number }> {
  await getRun(db, runId);
  const seed = await currentRating(db);
  const est = estimatePuzzleRating(answers, seed);
  await db.transaction(async () => {
    let before = seed;
    for (let i = 0; i < answers.length; i++) {
      const a = answers[i]!;
      const after = est.trajectory[i]!;
      if (a.puzzleId && (await db.get('SELECT 1 FROM puzzles WHERE puzzle_id = ?', [a.puzzleId]))) {
        await db.run(
          `INSERT INTO puzzle_attempts (id, puzzle_id, mode, submitted_moves, is_correct, rating_before, rating_after, time_spent_ms, attempted_at)
           VALUES (?, ?, 'CALIBRATION', ?, ?, ?, ?, ?, ?)`,
          [ids.newId(), a.puzzleId, JSON.stringify(a.submittedMoves ?? []), a.correct ? 1 : 0, before, after, a.timeSpentMs ?? 0, time.nowIso()],
        );
      }
      before = after;
    }
    await db.run('UPDATE calibration_runs SET puzzle_test_score = ?, result_puzzle_rating = ? WHERE id = ?', [est.score, est.rating, runId]);
  });
  return { rating: est.rating, score: est.score };
}

export async function submitOpeningRecall(db: Db, runId: string, result: { correct: number; total: number }): Promise<number | null> {
  await getRun(db, runId);
  const pct = result.total > 0 ? (100 * result.correct) / result.total : null;
  await db.run('UPDATE calibration_runs SET opening_recall_pct = ? WHERE id = ?', [pct, runId]);
  return pct;
}

interface GameResultRow { player_color: 'WHITE' | 'BLACK'; result: string; engine_strength_cap: number | null; opponent_rating: number | null }
function scoreFor(row: GameResultRow): 0 | 0.5 | 1 | null {
  if (row.result === '1/2-1/2') return 0.5;
  if (row.result === '1-0') return row.player_color === 'WHITE' ? 1 : 0;
  if (row.result === '0-1') return row.player_color === 'BLACK' ? 1 : 0;
  return null;
}
function toAssessment(rows: GameResultRow[]): AssessmentGameResult[] {
  const out: AssessmentGameResult[] = [];
  for (const r of rows) {
    const s = scoreFor(r);
    const opp = r.engine_strength_cap ?? r.opponent_rating;
    if (s !== null && opp != null) out.push({ opponentElo: opp, score: s });
  }
  return out;
}

export interface CalibrationResult { runId: string; rating: number; puzzleRating: number; moduleLevels: ModuleLevels; baselineStarted: boolean }

/**
 * Completes a run. Game results default to the run's assessment games read from `games`
 * (opponent strength = engine_strength_cap, else opponent_rating). First INITIAL completion starts the 30-day baseline.
 */
export async function completeCalibration(db: Db, ids: IdSource, time: TimeSource, runId: string, opts: { games?: AssessmentGameResult[]; priorGames?: number } = {}): Promise<CalibrationResult> {
  const run = await getRun(db, runId);
  const profile = await ensureProfile(db, time);
  const seed = profile.calibrated_rating ?? profile.reported_lichess_rapid ?? SEED_LICHESS_RAPID;
  let games = opts.games;
  if (!games) {
    const gameIds = parseJson<string[]>(run.assessment_game_ids, []);
    const rows: GameResultRow[] = [];
    for (const gid of gameIds) {
      const r = await db.get<GameResultRow>("SELECT player_color, result, engine_strength_cap, opponent_rating FROM games WHERE id = ? AND status = 'COMPLETED'", [gid]);
      if (r) rows.push(r);
    }
    games = toAssessment(rows);
  }
  const rating = estimateRatingFromGames(games, seed, opts.priorGames ?? PRIOR_GAMES);
  const puzzleRating = run.result_puzzle_rating ?? profile.calibrated_puzzle_rating ?? rating;
  const levels = moduleLevelsFor(rating, puzzleRating, run.opening_recall_pct);
  const now = time.nowIso();
  let baselineStarted = false;
  await db.transaction(async () => {
    await db.run('UPDATE calibration_runs SET result_rating = ?, result_puzzle_rating = ?, module_levels = ?, completed_at = ? WHERE id = ?',
      [rating, puzzleRating, JSON.stringify(levels), now, runId]);
    baselineStarted = run.run_type === 'INITIAL' && profile.baseline_started_at == null;
    await db.run(
      `UPDATE player_profile SET calibrated_rating = ?, calibrated_puzzle_rating = ?, calibration_status = 'COMPLETE',
         baseline_started_at = COALESCE(baseline_started_at, ?), updated_at = ? WHERE id = 1`,
      [rating, puzzleRating, baselineStarted ? now : null, now],
    );
    await db.run("INSERT INTO rating_history (id, source, rating, recorded_at) VALUES (?, 'APP_CALIBRATED', ?, ?)", [ids.newId(), rating, now]);
    await db.run("INSERT INTO rating_history (id, source, rating, recorded_at) VALUES (?, 'APP_PUZZLE', ?, ?)", [ids.newId(), puzzleRating, now]);
    await audit(db, ids, time, 'CALIBRATION_COMPLETED', { runId, runType: run.run_type, rating, puzzleRating, games: games!.length, baselineStarted });
  });
  return { runId, rating, puzzleRating, moduleLevels: levels, baselineStarted };
}

export const MONTHLY_PRIOR_GAMES = 4;
export const MIN_MONTHLY_GAMES = 3;

/** True when no calibration completed in the last 30 days. */
export async function isMonthlyRecalibrationDue(db: Db, time: TimeSource): Promise<boolean> {
  const last = await db.get<{ c: string | null }>('SELECT MAX(completed_at) AS c FROM calibration_runs WHERE completed_at IS NOT NULL');
  if (!last?.c) return true;
  return time.nowMs() - Date.parse(last.c) >= 30 * DAY_MS;
}

/**
 * Monthly re-calibration (FR-PLAY-01): trailing-30-day completed in-app games with an engine cap plus imported
 * Lichess/OTB games with an opponent rating, prior = MONTHLY_PRIOR_GAMES virtual draws vs the current rating.
 * With fewer than MIN_MONTHLY_GAMES results the rating is carried forward unchanged (still recorded as a run).
 * Puzzle rating = current ladder rating.
 */
export async function monthlyRecalibration(db: Db, ids: IdSource, time: TimeSource): Promise<CalibrationResult & { gamesUsed: number }> {
  const profile = await ensureProfile(db, time);
  const current = profile.calibrated_rating ?? profile.reported_lichess_rapid ?? SEED_LICHESS_RAPID;
  const since = addDays(time.nowIso(), -30);
  const rows = await db.all<GameResultRow & { id: string }>(
    `SELECT id, player_color, result, engine_strength_cap, opponent_rating FROM games
     WHERE status = 'COMPLETED' AND COALESCE(completed_at, started_at) >= ?`, [since]);
  const games = toAssessment(rows);
  const used = games.length >= MIN_MONTHLY_GAMES ? games : [];
  const runId = await startCalibration(db, ids, time, 'MONTHLY');
  await db.run('UPDATE calibration_runs SET assessment_game_ids = ?, result_puzzle_rating = ? WHERE id = ?',
    [JSON.stringify(rows.map((r) => r.id)), profile.calibrated_puzzle_rating, runId]);
  // With no games the prior alone solves to exactly the current rating (carry-forward).
  const res = await completeCalibration(db, ids, time, runId, { games: used, priorGames: MONTHLY_PRIOR_GAMES });
  return { ...res, gamesUsed: used.length };
}
