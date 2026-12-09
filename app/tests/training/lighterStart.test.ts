// D-29 lighter start: provisional rating from day one, optional puzzle Level check, refinement over the first Sparring games;
// plus the calibration-run hygiene fixes of the audit (one open run, atomic opening, MONTHLY prior).
import { describe, expect, it } from 'vitest';
import { freshDb } from '../shared/testDb';
import { FakeTime, insertGame, insertSparringGame, seqIds } from './helpers';
import {
  completeCalibration, dedupeOpenRuns, estimateRatingFromGames, gameCountsAsReal, getProfile, levelCheckPuzzleRating, MAX_ASSESSMENT_GAMES,
  MIN_PLAYER_MOVES, MONTHLY_PRIOR_GAMES, monthlyRecalibration, openRunIfNone, provisionalRating, pruneEmptyOpenRuns, recordAssessmentGame,
  refineRatingFromSparring, sparringAssessment, startBaselineIfNeeded, startCalibration, submitPuzzleTest,
} from '../../src/domain/calibration';

const count = async (db: Awaited<ReturnType<typeof freshDb>>, sql: string) => Number((await db.get<{ c: number }>(sql))!.c);
const OPEN = 'SELECT COUNT(*) AS c FROM calibration_runs WHERE completed_at IS NULL';

describe('provisional rating maths (reuses the existing estimator, no new formula)', () => {
  it('is exactly the seed with no evidence', () => {
    expect(provisionalRating(1608, null, [])).toBe(1608);
  });

  it('a puzzle result is ONE virtual draw against the puzzle rating next to the two seed draws: it pulls toward the puzzle rating by about a third, not all the way', () => {
    const r = provisionalRating(1608, 1908, []);
    expect(r).toBe(estimateRatingFromGames([{ opponentElo: 1908, score: 0.5 }], 1608)); // same estimator, same prior
    expect(r).toBeGreaterThan(1608);
    expect(r).toBeLessThan((1608 + 1908) / 2); // the seed outweighs the puzzle result 2:1
    expect(provisionalRating(1608, 1308, [])).toBeLessThan(1608);
  });

  it('real games then move it on through the same estimator', () => {
    const wins = Array(4).fill({ opponentElo: 2100, score: 1 as const });
    const r = provisionalRating(1608, 1708, wins);
    expect(r).toBe(estimateRatingFromGames([{ opponentElo: 1708, score: 0.5 }, ...wins], 1608));
    expect(r).toBeGreaterThan(provisionalRating(1608, 1708, []));
  });
});

describe('what counts as a real assessment game', () => {
  it('needs ten moves by the player, unless it ended by checkmate or on the clock', () => {
    expect(MIN_PLAYER_MOVES).toBe(10);
    expect(gameCountsAsReal({ terminationReason: 'RESIGNATION', playerMoves: 9 })).toBe(false);
    expect(gameCountsAsReal({ terminationReason: 'RESIGNATION', playerMoves: 10 })).toBe(true);
    expect(gameCountsAsReal({ terminationReason: 'CHECKMATE', playerMoves: 2 })).toBe(true);
    expect(gameCountsAsReal({ terminationReason: 'TIME_FORFEIT', playerMoves: 1 })).toBe(true);
    expect(gameCountsAsReal({ terminationReason: 'DRAW_BY_AGREEMENT', playerMoves: 4 })).toBe(false);
    expect(gameCountsAsReal({ terminationReason: null, playerMoves: 30 })).toBe(true);
  });

  it('is read from the games table: only finished standard Sparring games against the ladder engine count', async () => {
    const db = await freshDb(); const t = '2026-12-01T10:00:00.000Z';
    await insertSparringGame(db, { id: 'ok', at: t, result: '1-0' });
    await insertSparringGame(db, { id: 'quick-resign', at: t, result: '0-1', playerMoves: 3 });
    await insertSparringGame(db, { id: 'quick-mate', at: t, result: '0-1', playerMoves: 2, termination: 'CHECKMATE' });
    await insertSparringGame(db, { id: 'special', at: t, result: '1-0', source: 'IN_APP_TORTURE' });
    await insertSparringGame(db, { id: 'boa', at: t, result: '1-0', profile: 'BOA' });
    await insertSparringGame(db, { id: 'odd-start', at: t, result: '1-0', startingFen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' });
    await insertSparringGame(db, { id: 'uncapped', at: t, result: '1-0', cap: null }); // Master / Apex: counts as a game, but has no known opponent strength
    await insertGame(db, { id: 'import', source: 'LICHESS_IMPORT', completedAt: t, result: '1-0', opponentRating: 1700 });
    const a = await sparringAssessment(db);
    expect(a.counted).toBe(3); // ok, quick-mate, uncapped
    expect(a.results).toHaveLength(2); // the uncapped game has no opponent strength to rate against
    expect(a.beyondWindow).toBe(false);
  });

  it('only the first six count; a seventh puts the player beyond the assessment window', async () => {
    const db = await freshDb();
    for (let i = 0; i < MAX_ASSESSMENT_GAMES + 1; i++) await insertSparringGame(db, { id: `g${i}`, at: `2026-12-0${i + 1}T10:00:00.000Z`, result: '1-0' });
    const a = await sparringAssessment(db);
    expect(a.counted).toBe(MAX_ASSESSMENT_GAMES);
    expect(a.beyondWindow).toBe(true);
  });
});

describe('refining the rating over the first Sparring games', () => {
  it('starts at the seed, moves with each real game, ignores a quick resign, is idempotent and stops moving after the window', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    expect(await refineRatingFromSparring(db, ids, time)).toBeNull(); // nothing yet: the seed stays, calibrated_rating stays empty
    expect((await getProfile(db))!.calibrated_rating).toBeNull();

    await insertSparringGame(db, { id: 'g0', at: '2026-12-01T10:00:00.000Z', result: '0-1', playerMoves: 4 }); // quick resign
    expect(await refineRatingFromSparring(db, ids, time)).toBeNull();

    await insertSparringGame(db, { id: 'g1', at: '2026-12-01T11:00:00.000Z', result: '1-0', cap: 2100 });
    const r1 = (await refineRatingFromSparring(db, ids, time))!;
    expect(r1).toBe(provisionalRating(1608, null, [{ opponentElo: 2100, score: 1 }]));
    expect(r1).toBeGreaterThan(1608);
    expect(await refineRatingFromSparring(db, ids, time)).toBeNull(); // same evidence: nothing to write
    expect((await getProfile(db))!.calibrated_rating).toBe(r1);
    expect(await count(db, "SELECT COUNT(*) AS c FROM rating_history WHERE source = 'APP_CALIBRATED'")).toBe(1);

    for (let i = 2; i <= 6; i++) await insertSparringGame(db, { id: `g${i}`, at: `2026-12-0${i}T10:00:00.000Z`, result: '0-1', cap: 2100 });
    const r6 = (await refineRatingFromSparring(db, ids, time))!;
    expect(r6).toBeLessThan(r1);

    // A monthly re-calibration later moves the rating; a 7th game must not overwrite it.
    await db.run('UPDATE player_profile SET calibrated_rating = 1777 WHERE id = 1');
    await insertSparringGame(db, { id: 'g7', at: '2026-12-08T10:00:00.000Z', result: '1-0' });
    expect(await refineRatingFromSparring(db, ids, time)).toBeNull();
    expect((await getProfile(db))!.calibrated_rating).toBe(1777);
  });

  it('the optional Level check feeds the same estimate, and finishing it after some games does not double count them', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    await insertSparringGame(db, { id: 'g1', at: '2026-12-01T10:00:00.000Z', result: '1-0', cap: 2000 });
    await refineRatingFromSparring(db, ids, time);
    const run = await startCalibration(db, ids, time, 'INITIAL');
    const pt = await submitPuzzleTest(db, ids, time, run, Array.from({ length: 18 }, () => ({ puzzleRating: 1900, correct: true })));
    const res = await completeCalibration(db, ids, time, run);
    expect(res.rating).toBe(provisionalRating(1608, pt.rating, [{ opponentElo: 2000, score: 1 }])); // seed prior once, game once
    expect(await levelCheckPuzzleRating(db)).toBe(pt.rating);
    // later refinement keeps the puzzle result in the estimate
    await insertSparringGame(db, { id: 'g2', at: '2026-12-02T10:00:00.000Z', result: '0-1', cap: 2000 });
    expect(await refineRatingFromSparring(db, ids, time)).toBe(provisionalRating(1608, pt.rating, [{ opponentElo: 2000, score: 1 }, { opponentElo: 2000, score: 0 }]));
  });
});

describe('the baseline clock starts on the first plan day', () => {
  it('startBaselineIfNeeded writes it once and never moves it', async () => {
    const db = await freshDb(); const time = new FakeTime();
    await startBaselineIfNeeded(db, time);
    const first = (await getProfile(db))!.baseline_started_at;
    expect(first).toBe(time.nowIso());
    time.advanceDays(3);
    await startBaselineIfNeeded(db, time);
    expect((await getProfile(db))!.baseline_started_at).toBe(first);
  });

  it('a later Level check does not move a baseline that a plan day already started', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    await startBaselineIfNeeded(db, time);
    const first = (await getProfile(db))!.baseline_started_at;
    time.advanceDays(2);
    const run = await startCalibration(db, ids, time, 'INITIAL');
    const res = await completeCalibration(db, ids, time, run);
    expect(res.baselineStarted).toBe(false);
    expect((await getProfile(db))!.baseline_started_at).toBe(first);
  });
});

describe('calibration runs: one open run at a time (audit P2)', () => {
  it('openRunIfNone is atomic: simultaneous callers end with exactly one open run', async () => {
    const db = await freshDb(); const ids = seqIds();
    const got = await Promise.all([openRunIfNone(db, ids, 'INITIAL'), openRunIfNone(db, ids, 'INITIAL'), openRunIfNone(db, ids, 'MONTHLY')]);
    expect(new Set(got).size).toBe(1);
    expect(await count(db, OPEN)).toBe(1);
  });

  it('startCalibration twice (two quick taps) reuses the open run', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    const [a, b] = await Promise.all([startCalibration(db, ids, time, 'INITIAL'), startCalibration(db, ids, time, 'INITIAL')]);
    expect(a).toBe(b);
    expect(await count(db, 'SELECT COUNT(*) AS c FROM calibration_runs')).toBe(1);
  });

  it('stale duplicates from an older build are merged into the oldest run (games and puzzle result kept) and removed', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    await db.run("INSERT INTO calibration_runs (id, run_type, assessment_game_ids) VALUES ('r1', 'INITIAL', '[\"a\"]')");
    await db.run("INSERT INTO calibration_runs (id, run_type, assessment_game_ids, puzzle_test_score, result_puzzle_rating) VALUES ('r2', 'INITIAL', '[\"a\",\"b\"]', 0.7, 1650)");
    await db.run("INSERT INTO calibration_runs (id, run_type) VALUES ('r3', 'INITIAL')");
    const keep = (await dedupeOpenRuns(db))!;
    expect(keep.id).toBe('r1');
    expect(JSON.parse(keep.assessment_game_ids)).toEqual(['a', 'b']);
    expect(keep).toMatchObject({ puzzle_test_score: 0.7, result_puzzle_rating: 1650 });
    expect(await count(db, 'SELECT COUNT(*) AS c FROM calibration_runs')).toBe(1);
    await recordAssessmentGame(db, keep.id, 'c'); // the survivor is a normal run
    expect(await startCalibration(db, ids, time, 'INITIAL')).toBe('r1');
  });

  it('an empty open run is an orphan and is pruned; a run with data is kept', async () => {
    const db = await freshDb();
    await db.run("INSERT INTO calibration_runs (id, run_type) VALUES ('orphan', 'MONTHLY')");
    await pruneEmptyOpenRuns(db);
    expect(await count(db, OPEN)).toBe(0);
    await db.run("INSERT INTO calibration_runs (id, run_type, assessment_game_ids) VALUES ('real', 'MONTHLY', '[\"x\"]')");
    await pruneEmptyOpenRuns(db);
    expect(await count(db, OPEN)).toBe(1);
  });
});

describe('MONTHLY runs use the MONTHLY prior, however they are completed (audit P3)', () => {
  it('completing a MONTHLY run through the generic path equals the 4-draw-prior estimate, not the 2-draw one', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    const init = await startCalibration(db, ids, time, 'INITIAL');
    const first = await completeCalibration(db, ids, time, init, { games: [] });
    time.advanceDays(31);
    const games = ['1-0', '1-0', '1-0', '1/2-1/2'];
    for (const [i, result] of games.entries()) await insertGame(db, { id: `m${i}`, cap: 2000, result, completedAt: time.nowIso() });
    const run = await startCalibration(db, ids, time, 'MONTHLY');
    for (let i = 0; i < games.length; i++) await recordAssessmentGame(db, run, `m${i}`);
    const res = await completeCalibration(db, ids, time, run);
    const results = games.map((g) => ({ opponentElo: 2000, score: (g === '1-0' ? 1 : 0.5) as 0.5 | 1 }));
    expect(res.rating).toBe(estimateRatingFromGames(results, first.rating, MONTHLY_PRIOR_GAMES));
    expect(res.rating).not.toBe(estimateRatingFromGames(results, first.rating, 2));
  });

  it('a monthly run with fewer than four games leaves the player looking calibrated: nothing derived from the run asks for more assessment games', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    const init = await startCalibration(db, ids, time, 'INITIAL');
    await completeCalibration(db, ids, time, init, { games: [] });
    time.advanceDays(31);
    await insertGame(db, { id: 'm0', cap: 2000, result: '1-0', completedAt: time.nowIso() });
    const m = await monthlyRecalibration(db, ids, time);
    expect(m.gamesUsed).toBe(0); // fewer than MIN_MONTHLY_GAMES: carried forward
    expect(await count(db, OPEN)).toBe(0); // and no run is left open
    expect((await sparringAssessment(db)).counted).toBe(0); // the assessment count comes from real Sparring games only, never from run rows
  });
});
