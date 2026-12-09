// H-11: monthly re-calibration and Day-30 KPI recalibration are triggered on app start when due.
import { describe, expect, it } from 'vitest';
import { freshDb } from '../shared/testDb';
import { FakeTime, seqIds } from './helpers';
import { TrainingServices } from '../../src/services/trainingServices';

async function calibrated() {
  const db = await freshDb();
  const time = new FakeTime();
  const t = new TrainingServices({ db, time, ids: seqIds() });
  await t.profile.ensure({ displayName: 'P' });
  await t.readiness.seedDefaults();
  return { db, time, t };
}
const count = async (db: Awaited<ReturnType<typeof freshDb>>, sql: string) => Number((await db.get<{ c: number }>(sql))!.c);

describe('training maintenance on app start (H-11)', () => {
  it('does nothing before the first calibration (an empty history is not a due re-calibration)', async () => {
    const { t, db } = await calibrated();
    const r = await t.maintenance.runDue();
    expect(r.monthly).toEqual({ ran: false, reason: 'NOT_CALIBRATED' });
    expect(r.day30).toBeNull();
    expect(await count(db, 'SELECT COUNT(*) c FROM calibration_runs')).toBe(0);
  });

  it('runs the monthly re-calibration once 30 days after the last completed run, and only then', async () => {
    const { t, time, db } = await calibrated();
    const run = await t.calibration.start('INITIAL');
    await t.calibration.complete(run, { games: [{ opponentElo: 1600, score: 1 }] });
    expect((await t.maintenance.runDue()).monthly).toEqual({ ran: false, reason: 'NOT_DUE' });
    time.advanceDays(29);
    expect((await t.maintenance.runDue()).monthly).toMatchObject({ ran: false, reason: 'NOT_DUE' });
    time.advanceDays(2);
    const due = (await t.maintenance.runDue()).monthly;
    expect(due).toMatchObject({ ran: true, gamesUsed: 0 });
    expect(await count(db, "SELECT COUNT(*) c FROM calibration_runs WHERE run_type = 'MONTHLY' AND completed_at IS NOT NULL")).toBe(1);
    expect((await t.maintenance.runDue()).monthly).toMatchObject({ ran: false, reason: 'NOT_DUE' }); // idempotent
    expect(await count(db, "SELECT COUNT(*) c FROM calibration_runs WHERE run_type = 'MONTHLY'")).toBe(1);
  });

  it('never touches a calibration the player has open', async () => {
    const { t, time, db } = await calibrated();
    const run = await t.calibration.start('INITIAL');
    await t.calibration.complete(run, { games: [{ opponentElo: 1600, score: 1 }] });
    time.advanceDays(40);
    const open = await t.calibration.start('MONTHLY');
    await db.run("UPDATE calibration_runs SET assessment_game_ids = '[\"g1\"]' WHERE id = ?", [open]); // it holds data: not an orphan
    expect((await t.maintenance.runDue()).monthly).toEqual({ ran: false, reason: 'RUN_IN_PROGRESS' });
    expect(await count(db, 'SELECT COUNT(*) c FROM calibration_runs WHERE completed_at IS NULL')).toBe(1);
  });

  it('an empty open run (orphan) does not block the month forever: it is pruned and the month runs', async () => {
    const { t, time, db } = await calibrated();
    const run = await t.calibration.start('INITIAL');
    await t.calibration.complete(run, { games: [{ opponentElo: 1600, score: 1 }] });
    time.advanceDays(40);
    await t.calibration.start('MONTHLY'); // nothing recorded in it
    expect((await t.maintenance.runDue()).monthly).toMatchObject({ ran: true });
    expect(await count(db, 'SELECT COUNT(*) c FROM calibration_runs WHERE completed_at IS NULL')).toBe(0);
  });

  it('Day-30 proposals appear after the baseline, are logged once, and are only written when accepted', async () => {
    const { t, time, db } = await calibrated();
    const run = await t.calibration.start('INITIAL');
    await t.calibration.complete(run, { games: [{ opponentElo: 1600, score: 1 }] });
    time.advanceDays(10);
    expect((await t.maintenance.runDue()).day30).toBeNull(); // baseline still running
    time.advanceDays(21);
    const first = (await t.maintenance.runDue()).day30!;
    expect(first.day).toBeGreaterThan(30);
    expect(first.proposals).toHaveLength(10);
    await t.maintenance.runDue();
    expect(await count(db, "SELECT COUNT(*) c FROM audit_log WHERE event = 'KPI_DAY30_PROPOSED'")).toBe(1);
    expect(await count(db, "SELECT COUNT(*) c FROM kpi_targets WHERE set_by = 'DAY30_RECALIBRATION'")).toBe(0); // nothing written yet

    const written = await t.maintenance.acceptDay30({ acceptedIds: ['BO-01', 'BO-02'], targetOverrides: { 'BO-02': 55 } });
    expect(written).toHaveLength(2);
    const rows = await db.all<{ kpi_id: string; target_value: number; status: string }>("SELECT kpi_id, target_value, status FROM kpi_targets WHERE set_by = 'DAY30_RECALIBRATION' ORDER BY kpi_id");
    expect(rows.map((r) => r.kpi_id)).toEqual(['BO-01', 'BO-02']);
    expect(rows.find((r) => r.kpi_id === 'BO-02')!.target_value).toBe(55);
    expect((await t.maintenance.runDue()).day30).toBeNull(); // decided: not asked again
    await expect(t.maintenance.acceptDay30()).rejects.toThrow(/no KPI target proposals/);
  });

  it('declining everything is a recorded decision (no rows, not asked again) and bad overrides are refused', async () => {
    const { t, time, db } = await calibrated();
    const run = await t.calibration.start('INITIAL');
    await t.calibration.complete(run, { games: [{ opponentElo: 1600, score: 1 }] });
    time.advanceDays(31);
    await expect(t.maintenance.acceptDay30({ targetOverrides: { 'BO-01': -3 } })).rejects.toThrow(/at least 0/);
    expect(await t.maintenance.acceptDay30({ acceptedIds: [] })).toEqual([]);
    expect(await count(db, "SELECT COUNT(*) c FROM audit_log WHERE event = 'KPI_DAY30_RECALIBRATION'")).toBe(1);
    expect((await t.maintenance.runDue()).day30).toBeNull();
  });
});
