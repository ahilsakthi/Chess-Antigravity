// TRAINING workstream — Woodpecker Cycle Engine and puzzle modes (FR-TAC-01..05, D-04, BRD §3.7).
//
// Rules enforced by the DB (001_initial.sql) and relied on here: a set locks only with 300-800 puzzles; the puzzle
// list and lock time are immutable after locking; cycles start only on locked sets; one attempt per puzzle per cycle.
//
// PROPOSED defaults: band = calibrated puzzle rating ±150, widened in 50-pt steps up to ±400 if the pack is thin;
// 50% of the set reserved for the top-5 missed motifs (proportional to miss counts); default size 500.
// Puzzle ladder rating: plain Elo (not Glicko) — K = 32 for the first 30 rated attempts (provisional), then 16.
// Daily warm-up: hard cap 15 minutes, up to 15 puzzles (up to 5 from the failed set, rest at rating-100).
import type { Db, IdSource, TimeSource } from '../shared/platform';
import {
  HOUR_MS, addMs, audit, currentPuzzleRating, eloUpdate, parseJson, readSettings, type Rng,
} from './calibration';
import { playUci, positionFromFen } from './srsScheduler';

export class TrainingError extends Error {
  constructor(public readonly code: string, message?: string) { super(message ?? code); this.name = 'TrainingError'; }
}

// ------------------------------------------------------------------ schedule (pure)
export const INITIAL_CYCLE_DAYS = 28;
export const SET_SIZE_MIN = 300;
export const SET_SIZE_MAX = 800;
export const DEFAULT_SET_SIZE = 500;
export const RATING_BAND = 150;
export const MOTIF_SHARE = 0.5;

/** D_n = max(1, ceil(D_{n-1} / 2)). */
export function nextCycleDays(prev: number): number { return Math.max(1, Math.ceil(prev / 2)); }
/** Full schedule ending at the first 1-day cycle: 28 -> [28, 14, 7, 4, 2, 1]. */
export function cycleSchedule(initial = INITIAL_CYCLE_DAYS): number[] {
  const out = [initial];
  while (out[out.length - 1]! > 1) out.push(nextCycleDays(out[out.length - 1]!));
  return out;
}

// ------------------------------------------------------------------ grading (pure)
export interface PuzzleRow {
  puzzle_id: string; fen: string; moves_uci: string; rating: number; rating_deviation: number; popularity: number; nb_plays: number; themes: string;
}

export interface GradeResult { correct: boolean; complete: boolean; failedAtPly: number | null; solution: string[] }

/**
 * Grades a submitted line against a Lichess-format puzzle (moves_uci[0] = opponent setup move). `submitted` holds the
 * full line after the setup move, opponent replies included (interactive UI auto-fills them; blind mode requires the
 * player to supply them). A different final move that also checkmates is accepted (Lichess rule).
 */
export function gradePuzzleLine(fen: string, movesUci: string[], submitted: string[]): GradeResult {
  const solution = movesUci.slice(1);
  const pos = positionFromFen(fen);
  if (!movesUci[0] || !playUci(pos, movesUci[0])) return { correct: false, complete: false, failedAtPly: 0, solution };
  for (let i = 0; i < solution.length; i++) {
    const sub = submitted[i];
    if (sub === undefined) return { correct: false, complete: false, failedAtPly: i, solution };
    if (sub === solution[i]) { playUci(pos, sub); continue; }
    const isPlayerPly = i % 2 === 0;
    if (isPlayerPly && i === solution.length - 1) {
      const alt = pos.clone();
      if (playUci(alt, sub) && alt.isCheckmate()) return { correct: true, complete: true, failedAtPly: null, solution };
    }
    return { correct: false, complete: true, failedAtPly: i, solution };
  }
  return { correct: true, complete: true, failedAtPly: null, solution };
}

export function isBlindPuzzle(rating: number, threshold: number): boolean { return rating >= threshold; }

/** Blind submissions (rating >= threshold) must contain the full line; a partial line is rejected, not graded. */
export function assertBlindComplete(blind: boolean, movesUci: string[], submitted: string[]): void {
  if (blind && submitted.length < movesUci.length - 1) throw new TrainingError('BLIND_FULL_LINE_REQUIRED', 'Blind submission must include the full line before grading');
}

// ------------------------------------------------------------------ helpers
async function getPuzzle(db: Db, puzzleId: string): Promise<PuzzleRow> {
  const p = await db.get<PuzzleRow>('SELECT * FROM puzzles WHERE puzzle_id = ?', [puzzleId]);
  if (!p) throw new TrainingError('UNKNOWN_PUZZLE', `Unknown puzzle ${puzzleId}`);
  return p;
}

export async function recordFailedPuzzle(db: Db, time: TimeSource, puzzleId: string): Promise<void> {
  await db.run(
    `INSERT INTO failed_puzzles (puzzle_id, first_failed_at, times_failed) VALUES (?, ?, 1)
     ON CONFLICT(puzzle_id) DO UPDATE SET times_failed = times_failed + 1`, [puzzleId, time.nowIso()]);
}

export async function failedPuzzles(db: Db): Promise<{ puzzle_id: string; first_failed_at: string; times_failed: number; rating: number }[]> {
  return db.all('SELECT f.*, p.rating FROM failed_puzzles f JOIN puzzles p ON p.puzzle_id = f.puzzle_id ORDER BY f.first_failed_at');
}

async function themeTableUsable(db: Db): Promise<boolean> {
  return !!(await db.get('SELECT 1 FROM puzzle_themes LIMIT 1'));
}

async function puzzleIdsWithTheme(db: Db, theme: string, lo: number, hi: number, limit: number): Promise<string[]> {
  const rows = (await themeTableUsable(db))
    ? await db.all<{ puzzle_id: string }>(
      `SELECT p.puzzle_id FROM puzzle_themes t JOIN puzzles p ON p.puzzle_id = t.puzzle_id
       WHERE t.theme = ? AND p.rating BETWEEN ? AND ? ORDER BY random() LIMIT ?`, [theme, lo, hi, limit])
    : await db.all<{ puzzle_id: string }>(
      `SELECT p.puzzle_id FROM puzzles p WHERE p.rating BETWEEN ? AND ?
       AND EXISTS (SELECT 1 FROM json_each(p.themes) j WHERE j.value = ?) ORDER BY random() LIMIT ?`, [lo, hi, theme, limit]);
  return rows.map((r) => r.puzzle_id);
}

// ------------------------------------------------------------------ motif weighting (FR-TAC-02)
/**
 * Top missed themes, normalised to sum 1: failed puzzle attempts (ladder/motif/warm-up/calibration and Woodpecker)
 * plus tactical motifs from coaching autopsies of the player's own moves. Coach motif names are assumed to use the
 * Lichess puzzle theme vocabulary.
 */
export async function motifWeightsFromMisses(db: Db, opts: { sinceIso?: string; topN?: number } = {}): Promise<Record<string, number>> {
  const since = opts.sinceIso ?? '';
  const counts = new Map<string, number>();
  const add = (t: string, n: number) => counts.set(t, (counts.get(t) ?? 0) + n);
  const rows = await db.all<{ theme: string; n: number }>(
    `SELECT j.value AS theme, COUNT(*) AS n FROM (
        SELECT puzzle_id FROM puzzle_attempts WHERE is_correct = 0 AND attempted_at >= ?
        UNION ALL SELECT puzzle_id FROM woodpecker_attempts WHERE is_correct = 0 AND attempted_at >= ?
     ) a JOIN puzzles p ON p.puzzle_id = a.puzzle_id, json_each(p.themes) j GROUP BY j.value`, [since, since]);
  for (const r of rows) add(r.theme, r.n);
  const coach = await db.all<{ theme: string; n: number }>(
    `SELECT j.value AS theme, COUNT(*) AS n FROM coaching_autopsies a
     JOIN game_moves m ON m.id = a.game_move_id JOIN games g ON g.id = m.game_id, json_each(a.tactical_motifs) j
     WHERE m.side = g.player_color AND a.created_at >= ? GROUP BY j.value`, [since]);
  for (const r of coach) add(r.theme, r.n);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, opts.topN ?? 5);
  const total = top.reduce((a, [, n]) => a + n, 0);
  return Object.fromEntries(top.map(([t, n]) => [t, n / total]));
}

/** Weighted random theme pick. */
export function pickWeighted(weights: Record<string, number>, rng: Rng): string | null {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  if (!total) return null;
  let x = rng() * total;
  for (const [k, w] of entries) { x -= w; if (x < 0) return k; }
  return entries[entries.length - 1]![0];
}

// ------------------------------------------------------------------ Woodpecker sets
export interface CreateSetInput { title: string; size?: number; puzzleRating?: number; band?: number; motifWeights?: Record<string, number> }

/** Chooses puzzle ids for a set: motif quotas first (MOTIF_SHARE of size), then random fill inside the band. */
export async function selectSetPuzzles(db: Db, input: CreateSetInput): Promise<{ ids: string[]; min: number; max: number }> {
  const size = input.size ?? DEFAULT_SET_SIZE;
  if (size < SET_SIZE_MIN || size > SET_SIZE_MAX) throw new TrainingError('SET_SIZE', `Set size must be ${SET_SIZE_MIN}-${SET_SIZE_MAX}`);
  const r = input.puzzleRating ?? (await currentPuzzleRating(db));
  let band = input.band ?? RATING_BAND;
  const count = async (b: number) => (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM puzzles WHERE rating BETWEEN ? AND ?', [r - b, r + b]))!.n;
  while ((await count(band)) < size && band < 400) band += 50;
  const lo = r - band, hi = r + band;
  if ((await count(band)) < size) throw new TrainingError('NOT_ENOUGH_PUZZLES', `Only ${await count(band)} puzzles in ${lo}-${hi}`);
  const chosen = new Set<string>();
  const weights = input.motifWeights ?? {};
  const wTotal = Object.values(weights).reduce((a, w) => a + w, 0);
  if (wTotal > 0) {
    for (const [theme, w] of Object.entries(weights)) {
      const quota = Math.floor((size * MOTIF_SHARE * w) / wTotal);
      if (quota <= 0) continue;
      let got = 0;
      for (const id of await puzzleIdsWithTheme(db, theme, lo, hi, quota + chosen.size)) {
        if (got >= quota) break;
        if (!chosen.has(id)) { chosen.add(id); got++; }
      }
    }
  }
  const fill = await db.all<{ puzzle_id: string }>('SELECT puzzle_id FROM puzzles WHERE rating BETWEEN ? AND ? ORDER BY random() LIMIT ?', [lo, hi, size + chosen.size]);
  for (const f of fill) { if (chosen.size >= size) break; chosen.add(f.puzzle_id); }
  return { ids: [...chosen], min: lo, max: hi };
}

/** Creates a DRAFT set (unlocked). Pass `puzzleIds` to use an explicit list (any size; locking enforces 300-800). */
export async function createSet(db: Db, ids: IdSource, time: TimeSource, input: CreateSetInput & { puzzleIds?: string[] }): Promise<string> {
  let list: string[], min: number, max: number;
  if (input.puzzleIds) {
    list = input.puzzleIds;
    const mm = await db.get<{ lo: number | null; hi: number | null }>(
      `SELECT MIN(rating) AS lo, MAX(rating) AS hi FROM puzzles WHERE puzzle_id IN (SELECT value FROM json_each(?))`, [JSON.stringify(list)]);
    min = mm?.lo ?? 0; max = mm?.hi ?? 0;
  } else {
    ({ ids: list, min, max } = await selectSetPuzzles(db, input));
  }
  const id = ids.newId();
  await db.transaction(async () => {
    await db.run('INSERT INTO woodpecker_sets (id, title, target_rating_min, target_rating_max, initial_cycle_days, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, input.title, min, max, INITIAL_CYCLE_DAYS, time.nowIso()]);
    let pos = 0;
    for (const pid of list) await db.run('INSERT INTO woodpecker_set_puzzles (set_id, puzzle_id, position) VALUES (?, ?, ?)', [id, pid, pos++]);
  });
  return id;
}

export interface WoodpeckerSetRow {
  id: string; title: string; target_rating_min: number; target_rating_max: number; initial_cycle_days: number; current_cycle_number: number;
  locked_at: string | null; status: 'DRAFT' | 'ACTIVE' | 'COOLDOWN' | 'COMPLETED'; cooldown_until: string | null; created_at: string;
}
export interface WoodpeckerCycleRow {
  id: string; set_id: string; cycle_number: number; target_duration_days: number; started_at: string; completed_at: string | null;
  total_puzzles: number; solved_correct: number; total_time_ms: number; cooldown_overridden: number;
}

export async function getSet(db: Db, setId: string): Promise<WoodpeckerSetRow> {
  const s = await db.get<WoodpeckerSetRow>('SELECT * FROM woodpecker_sets WHERE id = ?', [setId]);
  if (!s) throw new TrainingError('UNKNOWN_SET');
  return s;
}
export async function currentCycle(db: Db, setId: string): Promise<WoodpeckerCycleRow | undefined> {
  return db.get<WoodpeckerCycleRow>('SELECT * FROM woodpecker_cycles WHERE set_id = ? ORDER BY cycle_number DESC LIMIT 1', [setId]);
}

/** Locks the set and starts Cycle 1. The DB rejects sets outside 300-800 puzzles (whole call rolls back). */
export async function startSet(db: Db, ids: IdSource, time: TimeSource, setId: string): Promise<string> {
  const s = await getSet(db, setId);
  if (s.locked_at) throw new TrainingError('ALREADY_STARTED');
  const cycleId = ids.newId();
  await db.transaction(async () => {
    const now = time.nowIso();
    await db.run("UPDATE woodpecker_sets SET locked_at = ?, status = 'ACTIVE', current_cycle_number = 1 WHERE id = ?", [now, setId]);
    const n = (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM woodpecker_set_puzzles WHERE set_id = ?', [setId]))!.n;
    await db.run('INSERT INTO woodpecker_cycles (id, set_id, cycle_number, target_duration_days, started_at, total_puzzles) VALUES (?, ?, 1, ?, ?, ?)',
      [cycleId, setId, s.initial_cycle_days, now, n]);
  });
  return cycleId;
}

/** Next unattempted puzzle of the current cycle, in set order. */
export async function nextSetPuzzle(db: Db, setId: string): Promise<PuzzleRow | undefined> {
  const c = await currentCycle(db, setId);
  if (!c || c.completed_at) return undefined;
  return db.get<PuzzleRow>(
    `SELECT p.* FROM woodpecker_set_puzzles sp JOIN puzzles p ON p.puzzle_id = sp.puzzle_id
     WHERE sp.set_id = ? AND sp.puzzle_id NOT IN (SELECT puzzle_id FROM woodpecker_attempts WHERE cycle_id = ?)
     ORDER BY sp.position LIMIT 1`, [setId, c.id]);
}

export interface WoodpeckerSubmitResult extends GradeResult { blind: boolean; cycleCompleted: boolean; setCompleted: boolean; cooldownUntil: string | null }

export async function submitWoodpeckerAttempt(db: Db, ids: IdSource, time: TimeSource, input: { setId: string; puzzleId: string; submittedMoves: string[]; timeSpentMs: number }): Promise<WoodpeckerSubmitResult> {
  const s = await getSet(db, input.setId);
  if (s.status !== 'ACTIVE') throw new TrainingError('SET_NOT_ACTIVE', `Set is ${s.status}`);
  const c = (await currentCycle(db, input.setId))!;
  if (!(await db.get('SELECT 1 FROM woodpecker_set_puzzles WHERE set_id = ? AND puzzle_id = ?', [input.setId, input.puzzleId]))) throw new TrainingError('NOT_IN_SET');
  const p = await getPuzzle(db, input.puzzleId);
  const settings = await readSettings(db);
  const moves = parseJson<string[]>(p.moves_uci, []);
  const blind = isBlindPuzzle(p.rating, settings.blind_submission_threshold);
  assertBlindComplete(blind, moves, input.submittedMoves);
  const g = gradePuzzleLine(p.fen, moves, input.submittedMoves);
  const now = time.nowIso();
  let cycleCompleted = false, setCompleted = false, cooldownUntil: string | null = null;
  const already = new TrainingError('ALREADY_ATTEMPTED', 'You already answered this puzzle in this round. Go on to the next one.');
  try {
    await db.transaction(async () => {
    // A double tap submits the same puzzle twice: the second one must say so in words, not fail on the UNIQUE index.
    if (await db.get('SELECT 1 FROM woodpecker_attempts WHERE cycle_id = ? AND puzzle_id = ?', [c.id, p.puzzle_id])) throw already;
    await db.run(
      `INSERT INTO woodpecker_attempts (id, cycle_id, puzzle_id, blind_submission, submitted_moves, is_correct, time_spent_ms, attempted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [ids.newId(), c.id, p.puzzle_id, blind ? 1 : 0, JSON.stringify(input.submittedMoves), g.correct ? 1 : 0, input.timeSpentMs, now]);
    await db.run('UPDATE woodpecker_cycles SET solved_correct = solved_correct + ?, total_time_ms = total_time_ms + ? WHERE id = ?', [g.correct ? 1 : 0, input.timeSpentMs, c.id]);
    if (!g.correct) await recordFailedPuzzle(db, time, p.puzzle_id);
    const done = (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM woodpecker_attempts WHERE cycle_id = ?', [c.id]))!.n;
    if (done >= c.total_puzzles) {
      cycleCompleted = true;
      setCompleted = c.target_duration_days <= 1;
      cooldownUntil = setCompleted ? null : addMs(now, settings.woodpecker_cooldown_hours * HOUR_MS);
      await db.run('UPDATE woodpecker_cycles SET completed_at = ? WHERE id = ?', [now, c.id]);
      await db.run('UPDATE woodpecker_sets SET status = ?, cooldown_until = ? WHERE id = ?', [setCompleted ? 'COMPLETED' : 'COOLDOWN', cooldownUntil, s.id]);
    }
    });
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: woodpecker_attempts/i.test(e.message)) throw already; // lost a race with another submit
    throw e;
  }
  return { ...g, blind, cycleCompleted, setCompleted, cooldownUntil };
}

/**
 * Starts Cycle n+1 with the halved duration. During cooldown this throws COOLDOWN_ACTIVE unless `override` is set;
 * an override is written to audit_log and flagged on the new cycle (cooldown_overridden = 1).
 */
export async function startNextCycle(db: Db, ids: IdSource, time: TimeSource, setId: string, opts: { override?: boolean } = {}): Promise<string> {
  const s = await getSet(db, setId);
  if (s.status !== 'COOLDOWN') throw new TrainingError('NOT_IN_COOLDOWN', `Set is ${s.status}`);
  const prev = (await currentCycle(db, setId))!;
  const inCooldown = !!s.cooldown_until && time.nowMs() < Date.parse(s.cooldown_until);
  if (inCooldown && !opts.override) throw new TrainingError('COOLDOWN_ACTIVE', `Cooldown until ${s.cooldown_until}`);
  const cycleId = ids.newId();
  const n = prev.cycle_number + 1;
  const days = nextCycleDays(prev.target_duration_days);
  await db.transaction(async () => {
    const now = time.nowIso();
    await db.run(
      'INSERT INTO woodpecker_cycles (id, set_id, cycle_number, target_duration_days, started_at, total_puzzles, cooldown_overridden) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [cycleId, setId, n, days, now, prev.total_puzzles, inCooldown ? 1 : 0]);
    await db.run("UPDATE woodpecker_sets SET current_cycle_number = ?, status = 'ACTIVE', cooldown_until = NULL WHERE id = ?", [n, setId]);
    if (inCooldown) await audit(db, ids, time, 'WOODPECKER_COOLDOWN_OVERRIDE', { setId, cycleNumber: n, cooldownUntil: s.cooldown_until, overriddenAt: now });
  });
  return cycleId;
}

// ------------------------------------------------------------------ puzzle ladder / motif / warm-up / failed set
export type PuzzleMode = 'LADDER' | 'MOTIF' | 'WARMUP' | 'CALIBRATION' | 'FAILED_SET';
export const PROVISIONAL_ATTEMPTS = 30;
export function ladderK(ratedAttempts: number): number { return ratedAttempts < PROVISIONAL_ATTEMPTS ? 32 : 16; }

export interface PuzzleSubmitResult extends GradeResult { attemptId: string; blind: boolean; ratingBefore: number; ratingAfter: number }

/** Records a non-Woodpecker attempt. Only LADDER moves the puzzle rating (stored on profile + rating_history APP_PUZZLE). */
export async function submitPuzzleAttempt(db: Db, ids: IdSource, time: TimeSource, input: { puzzleId: string; mode: Exclude<PuzzleMode, 'CALIBRATION'>; submittedMoves: string[]; timeSpentMs: number }): Promise<PuzzleSubmitResult> {
  const p = await getPuzzle(db, input.puzzleId);
  const settings = await readSettings(db);
  const moves = parseJson<string[]>(p.moves_uci, []);
  const blind = isBlindPuzzle(p.rating, settings.blind_submission_threshold);
  assertBlindComplete(blind, moves, input.submittedMoves);
  const g = gradePuzzleLine(p.fen, moves, input.submittedMoves);
  const before = await currentPuzzleRating(db);
  let after = before;
  if (input.mode === 'LADDER') {
    const n = (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM puzzle_attempts WHERE mode = 'LADDER'"))!.n;
    after = eloUpdate(before, p.rating, g.correct ? 1 : 0, ladderK(n));
  }
  const attemptId = ids.newId();
  const now = time.nowIso();
  await db.transaction(async () => {
    await db.run(
      `INSERT INTO puzzle_attempts (id, puzzle_id, mode, blind_submission, submitted_moves, is_correct, rating_before, rating_after, time_spent_ms, attempted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [attemptId, p.puzzle_id, input.mode, blind ? 1 : 0, JSON.stringify(input.submittedMoves), g.correct ? 1 : 0, before, after, input.timeSpentMs, now]);
    if (!g.correct) await recordFailedPuzzle(db, time, p.puzzle_id);
    if (input.mode === 'LADDER' && after !== before) {
      await db.run('UPDATE player_profile SET calibrated_puzzle_rating = ?, updated_at = ? WHERE id = 1', [after, now]);
      await db.run("INSERT INTO rating_history (id, source, rating, recorded_at) VALUES (?, 'APP_PUZZLE', ?, ?)", [ids.newId(), after, now]);
    }
  });
  return { ...g, attemptId, blind, ratingBefore: before, ratingAfter: after };
}

/** Next ladder puzzle: not attempted before, nearest to the current rating (random within ±100 when possible). */
export async function nextLadderPuzzle(db: Db, rating?: number): Promise<PuzzleRow | undefined> {
  const r = rating ?? (await currentPuzzleRating(db));
  const near = await db.get<PuzzleRow>(
    `SELECT * FROM puzzles WHERE rating BETWEEN ? AND ? AND puzzle_id NOT IN (SELECT puzzle_id FROM puzzle_attempts) ORDER BY random() LIMIT 1`, [r - 100, r + 100]);
  return near ?? db.get<PuzzleRow>(
    'SELECT * FROM puzzles WHERE puzzle_id NOT IN (SELECT puzzle_id FROM puzzle_attempts) ORDER BY ABS(rating - ?) LIMIT 1', [r]);
}

export const MOTIF_FOCUS_PROB = 0.7; // PROPOSED: 70% of motif drills come from the top missed themes

/** Motif drill: with p=0.7 a theme from the missed-theme weights, else any theme; rating ±200. */
export async function nextMotifPuzzle(db: Db, rng: Rng, weights?: Record<string, number>): Promise<{ puzzle: PuzzleRow; theme: string | null } | undefined> {
  const w = weights ?? (await motifWeightsFromMisses(db));
  const r = await currentPuzzleRating(db);
  const theme = rng() < MOTIF_FOCUS_PROB ? pickWeighted(w, rng) : null;
  if (theme) {
    const ids = await puzzleIdsWithTheme(db, theme, r - 200, r + 200, 1);
    if (ids[0]) return { puzzle: await getPuzzle(db, ids[0]), theme };
  }
  const p = await nextLadderPuzzle(db, r);
  return p ? { puzzle: p, theme: null } : undefined;
}

export const WARMUP_CAP_MS = 15 * 60 * 1000;
export const WARMUP_MAX_PUZZLES = 15;
export const WARMUP_FAILED_SHARE = 5;

/** Daily tactics warm-up (FR-TAC-05): hard-capped at 15 minutes from start. */
export class WarmupSession {
  private index = 0;
  readonly results: PuzzleSubmitResult[] = [];
  constructor(private readonly db: Db, private readonly ids: IdSource, private readonly time: TimeSource, readonly puzzles: PuzzleRow[], readonly startedAtMs: number) {}
  remainingMs(): number { return Math.max(0, WARMUP_CAP_MS - (this.time.nowMs() - this.startedAtMs)); }
  isOver(): boolean { return this.remainingMs() === 0 || this.index >= this.puzzles.length; }
  current(): PuzzleRow | undefined { return this.isOver() ? undefined : this.puzzles[this.index]; }
  async submit(submittedMoves: string[], timeSpentMs: number): Promise<PuzzleSubmitResult> {
    if (this.remainingMs() === 0) throw new TrainingError('WARMUP_TIME_UP', 'Warm-up is capped at 15 minutes');
    const p = this.current();
    if (!p) throw new TrainingError('WARMUP_DONE');
    const res = await submitPuzzleAttempt(this.db, this.ids, this.time, { puzzleId: p.puzzle_id, mode: 'WARMUP', submittedMoves, timeSpentMs });
    this.index++;
    this.results.push(res);
    return res;
  }
}

export async function buildWarmup(db: Db, ids: IdSource, time: TimeSource): Promise<WarmupSession> {
  const r = await currentPuzzleRating(db);
  const failed = await db.all<PuzzleRow>(
    'SELECT p.* FROM failed_puzzles f JOIN puzzles p ON p.puzzle_id = f.puzzle_id ORDER BY f.first_failed_at LIMIT ?', [WARMUP_FAILED_SHARE]);
  const rest = await db.all<PuzzleRow>(
    `SELECT * FROM puzzles WHERE rating BETWEEN ? AND ? AND puzzle_id NOT IN (SELECT puzzle_id FROM failed_puzzles) ORDER BY random() LIMIT ?`,
    [r - 250, r + 50, WARMUP_MAX_PUZZLES - failed.length]);
  return new WarmupSession(db, ids, time, [...failed, ...rest], time.nowMs());
}
