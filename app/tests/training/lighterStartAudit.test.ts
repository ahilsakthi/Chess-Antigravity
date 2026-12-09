// Audit round 2 for D-29: skipped Level check, monthly vs first-games refinement, Level check redo, prune safety.
import { describe, expect, it } from 'vitest';
import { freshDb } from '../shared/testDb';
import { FakeTime, insertSparringGame, seqIds } from './helpers';
import {
  completeCalibration, estimateRatingFromGames, getProfile, isMonthlyRecalibrationDue, monthlyRecalibration, provisionalRating, sparringAssessment, openRunIfNone, pruneEmptyOpenRuns,
  refineRatingFromSparring, startBaselineIfNeeded, startCalibration, submitPuzzleTest,
} from '../../src/domain/calibration';
import { TrainingServices } from '../../src/services/trainingServices';

const count = async (db: Awaited<ReturnType<typeof freshDb>>, sql: string) => Number((await db.get<{ c: number }>(sql))!.c);
const OPEN = 'SELECT COUNT(*) AS c FROM calibration_runs WHERE completed_at IS NULL';
const iso = (time: FakeTime, days: number) => new Date(time.nowMs() + days * 86_400_000).toISOString();

describe('skipped Level check: the rating keeps living (P2-1)', () => {
  it('no Level check, 4 games early, monthly run 30 days after the first plan day, and again the month after', async () => {
    const db = await freshDb(); const time = new FakeTime();
    const t = new TrainingServices({ db, time, ids: seqIds() });
    await t.profile.ensure({ displayName: 'P' });
    await t.readiness.seedDefaults();
    await startBaselineIfNeeded(db, time); // first plan day
    expect((await t.maintenance.runDue()).monthly).toEqual({ ran: false, reason: 'NOT_CALIBRATED' }); // too few games yet
    for (let i = 1; i <= 4; i++) await insertSparringGame(db, { id: `s${i}`, at: iso(time, i), result: '1-0', cap: 2100 });
    expect((await t.maintenance.runDue()).monthly).toEqual({ ran: false, reason: 'NOT_DUE' }); // enough games, month not over
    time.advanceDays(31);
    expect((await t.maintenance.runDue()).monthly).toMatchObject({ ran: true });
    expect(await count(db, "SELECT COUNT(*) AS c FROM calibration_runs WHERE run_type = 'MONTHLY' AND completed_at IS NOT NULL")).toBe(1);
    expect((await t.maintenance.runDue()).monthly).toMatchObject({ ran: false, reason: 'NOT_DUE' });
    time.advanceDays(31);
    expect((await t.maintenance.runDue()).monthly).toMatchObject({ ran: true });
  });
});

describe('a monthly re-calibration is never discarded by the first-games refinement (P2-2)', () => {
  it('level check day 0, 4 games days 1-3, monthly day 31, then games 5 and 6 leave the monthly rating alone', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    await startBaselineIfNeeded(db, time);
    const run = await startCalibration(db, ids, time, 'INITIAL');
    await submitPuzzleTest(db, ids, time, run, Array.from({ length: 18 }, () => ({ puzzleRating: 1600, correct: true })));
    await completeCalibration(db, ids, time, run);
    for (const [i, d] of [1, 2, 3, 3].entries()) { await insertSparringGame(db, { id: `a${i}`, at: iso(time, d), result: '1-0', cap: 2100 }); await refineRatingFromSparring(db, ids, time); }
    const day0 = time.nowMs();
    time.advanceDays(31);
    const m = await monthlyRecalibration(db, ids, time);
    expect((await getProfile(db))!.calibrated_rating).toBe(m.rating);
    await insertSparringGame(db, { id: 'a4', at: new Date(day0 + 32 * 86_400_000).toISOString(), result: '0-1', cap: 2100 });
    await insertSparringGame(db, { id: 'a5', at: new Date(day0 + 33 * 86_400_000).toISOString(), result: '0-1', cap: 2100 });
    expect(await refineRatingFromSparring(db, ids, time)).toBeNull();
    expect((await getProfile(db))!.calibrated_rating).toBe(m.rating);
  });

  it('the 7th game is stopped by the window itself (no monthly run, still inside 30 days): remove beyondWindow and this fails', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    for (let i = 1; i <= 6; i++) await insertSparringGame(db, { id: `w${i}`, at: `2026-12-0${i}T10:00:00.000Z`, result: '0-1', cap: 2100 });
    const r6 = (await refineRatingFromSparring(db, ids, time))!;
    await db.run('UPDATE player_profile SET calibrated_rating = 1777 WHERE id = 1'); // moved by something else
    await insertSparringGame(db, { id: 'w7', at: '2026-12-08T10:00:00.000Z', result: '1-0', cap: 2100 });
    expect(r6).not.toBe(1777);
    expect(await refineRatingFromSparring(db, ids, time)).toBeNull();
    expect((await getProfile(db))!.calibrated_rating).toBe(1777);
    expect(await count(db, "SELECT COUNT(*) AS c FROM rating_history WHERE source = 'APP_CALIBRATED'")).toBe(1);
  });
});

describe('a repeated Level check does not reset the rating (P2-3)', () => {
  it('blends the new puzzle result into the CURRENT rating and adds no misleading rating point', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    const r1 = await startCalibration(db, ids, time, 'INITIAL');
    await submitPuzzleTest(db, ids, time, r1, Array.from({ length: 18 }, () => ({ puzzleRating: 1700, correct: true })));
    await completeCalibration(db, ids, time, r1);
    await db.run('UPDATE player_profile SET calibrated_rating = 1900 WHERE id = 1'); // e.g. a monthly re-calibration moved it
    const r2 = await startCalibration(db, ids, time, 'INITIAL');
    await submitPuzzleTest(db, ids, time, r2, Array.from({ length: 18 }, () => ({ puzzleRating: 1700, correct: true })));
    const pr = (await db.get<{ result_puzzle_rating: number }>('SELECT result_puzzle_rating FROM calibration_runs WHERE id = ?', [r2]))!.result_puzzle_rating;
    const before = await count(db, "SELECT COUNT(*) AS c FROM rating_history WHERE source = 'APP_CALIBRATED'");
    const res = await completeCalibration(db, ids, time, r2);
    expect(res.rating).toBe(estimateRatingFromGames([{ opponentElo: pr, score: 0.5 }], 1900));
    expect(res.rating).toBeGreaterThan(1800); // nowhere near the 1608 seed it used to reset to
    expect((await getProfile(db))!.calibrated_rating).toBe(res.rating);
    expect(await count(db, "SELECT COUNT(*) AS c FROM rating_history WHERE source = 'APP_CALIBRATED'")).toBe(before + 1); // one point, the real new value
  });
});

describe('pruning never removes a run that monthlyRecalibration is filling (P3)', () => {
  it('a monthly run is born with the in-flight marker, so it is not "empty" even with no games and no puzzle rating', async () => {
    const db = await freshDb(); const ids = seqIds();
    await openRunIfNone(db, ids, 'MONTHLY', { gameIds: [], puzzleRating: null, nowMs: Date.now() });
    await pruneEmptyOpenRuns(db);
    expect(await count(db, OPEN)).toBe(1);
  });

  it('an in-flight run left by a crash is pruned once it is older than a few minutes, a fresh one is not', async () => {
    const db = await freshDb(); const ids = seqIds(); const now = Date.now();
    await openRunIfNone(db, ids, 'MONTHLY', { gameIds: [], puzzleRating: null, nowMs: now });
    await pruneEmptyOpenRuns(db, now + 60_000);
    expect(await count(db, OPEN)).toBe(1);
    await pruneEmptyOpenRuns(db, now + 10 * 60_000);
    expect(await count(db, OPEN)).toBe(0);
  });

  it('monthlyRecalibration refuses to take over an open run of another type', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    await startCalibration(db, ids, time, 'INITIAL');
    await expect(monthlyRecalibration(db, ids, time)).rejects.toThrow(/already open/);
    expect(await count(db, "SELECT COUNT(*) AS c FROM calibration_runs WHERE run_type = 'INITIAL' AND completed_at IS NULL")).toBe(1);
  });
});

describe('audit round 3', () => {
  it('a skipped player with games but no plan day yet is NOT due for the monthly run (no date to count from)', async () => {
    const db = await freshDb(); const time = new FakeTime();
    const t = new TrainingServices({ db, time, ids: seqIds() });
    await t.profile.ensure({ displayName: 'P' });
    await t.readiness.seedDefaults();
    for (let i = 1; i <= 4; i++) await insertSparringGame(db, { id: `n${i}`, at: iso(time, 0), result: '1-0', cap: 2100 });
    time.advanceDays(2);
    expect(await isMonthlyRecalibrationDue(db, time)).toBe(false);
    expect((await t.maintenance.runDue()).monthly).toMatchObject({ ran: false });
    expect(await count(db, 'SELECT COUNT(*) AS c FROM calibration_runs')).toBe(0);
  });

  it('skip the check, 6 games, monthly on day 31, first Level check on day 41: the monthly result is blended, not replaced by seed + games', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    await startBaselineIfNeeded(db, time);
    for (let i = 1; i <= 6; i++) { await insertSparringGame(db, { id: `k${i}`, at: iso(time, i), result: '1-0', cap: 2400 }); await refineRatingFromSparring(db, ids, time); }
    time.advanceDays(31);
    const m = await monthlyRecalibration(db, ids, time);
    const seedBased = provisionalRating(1608, 1608, (await sparringAssessment(db)).results);
    expect(Math.abs(m.rating - seedBased)).toBeGreaterThan(20); // the two differ, so the check below means something
    time.advanceDays(10);
    const run = await startCalibration(db, ids, time, 'INITIAL');
    await submitPuzzleTest(db, ids, time, run, Array.from({ length: 18 }, () => ({ puzzleRating: 1600, correct: true })));
    const pr = (await db.get<{ result_puzzle_rating: number }>('SELECT result_puzzle_rating FROM calibration_runs WHERE id = ?', [run]))!.result_puzzle_rating;
    const res = await completeCalibration(db, ids, time, run);
    expect(res.rating).toBe(estimateRatingFromGames([{ opponentElo: pr, score: 0.5 }], m.rating));
    expect(Math.abs(res.rating - m.rating)).toBeLessThan(Math.abs(res.rating - seedBased));
  });
});
