// Facade smoke test: TrainingServices wires the domain modules end to end.
import { describe, expect, it } from 'vitest';
import { freshDb } from '../shared/testDb';
import { FakeTime, insertPuzzles, seqIds } from './helpers';
import { TrainingServices } from '../../src/services/trainingServices';
import { mulberry32 } from '../../src/domain/calibration';

describe('TrainingServices facade', () => {
  it('runs a minimal training loop offline', async () => {
    const db = await freshDb();
    const t = new TrainingServices({ db, time: new FakeTime(), ids: seqIds(), rng: mulberry32(1) });
    await t.profile.ensure({ displayName: 'P' });
    const run = await t.calibration.start('INITIAL');
    await t.calibration.complete(run, { games: [{ opponentElo: 1600, score: 1 }] });
    expect(await t.readiness.seedDefaults()).toBe(10);

    const rep = await t.repertoire.create({ name: 'Main', color: 'BLACK', coverage: 'BLACK_VS_E4', arsenalType: 'CLASSICAL_PRIMARY' });
    await t.repertoire.importPgn(rep, '1. e4 c5 2. Nf3 d6 *');
    const session = await t.srs.buildSession();
    const card = session.current()!;
    expect(card).toMatchObject({ kind: 'CARD', ply: 2 });
    if (card.kind === 'CARD') expect((await session.review(card.nodeId, 'c7c5')).correct).toBe(true);

    await insertPuzzles(db, 20);
    const p = (await t.tactics.nextLadder())!;
    const r = await t.tactics.submit({ puzzleId: p.puzzle_id, mode: 'LADDER', submittedMoves: ['h5f7'], timeSpentMs: 5000 });
    expect(r.correct).toBe(true);

    const today = await t.plans.today();
    expect(today.sessionId).toBeTruthy();
    const report = await t.readiness.report();
    expect(report.kpis).toHaveLength(10);
    expect((await t.journal.due())).toEqual([]);
  });
});
