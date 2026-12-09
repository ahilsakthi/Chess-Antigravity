// PM review regressions on the REAL services (sql.js + Node Stockfish): flows a real player walks that the demo hides.
import { createNodeEngine } from '../../src/engine/nodeEngine';
import { EngineBridge } from '../../src/engine/engineBridge';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { createRealServices, type RealServicesDeps, type RealServicesHandle } from '../../src/integration/realServices';
import type { DeviceBudgets, UciEngine } from '../../src/shared/types';
import type { Db } from '../../src/shared/platform';
import { freshDb } from '../shared/testDb';
import { insertPuzzles, insertSparringGame } from '../training/helpers';
import { legalUciMoves } from '../../src/ui/chess';
import type { AppServices } from '../../src/ui/services';
import { FakeTime, MemorySecretStore, seqIds } from '../data/helpers';

const SMALL: DeviceBudgets['perMode'] = {
  SPARRING: { depth: 6, movetimeMs: 200 }, ANALYSIS: { depth: 6 }, COACH_LIVE: { depth: 6 }, COACHING: { depth: 6, movetimeMs: 200 },
};

describe('PM review: real-services flows', () => {
  let eng: UciEngine;
  beforeAll(async () => { eng = await createNodeEngine(); }, 60000);
  afterAll(async () => { await eng.quit(); });

  async function boot(time = new FakeTime()): Promise<{ H: RealServicesHandle; db: Db; time: FakeTime }> {
    const db = await freshDb();
    const deps: RealServicesDeps = {
      db, engine: new EngineBridge({ wasm: async () => eng }), secrets: new MemorySecretStore(), time, ids: seqIds(`p${Math.random().toString(36).slice(2, 6)}`),
      http: { async request() { return { status: 404, headers: {}, body: '' }; } },
      connectivity: { isOnline: async () => false },
      openBytes: (b) => openSqlJsDb(b),
      timers: { setInterval: () => 1, clearInterval: () => undefined },
      benchmarkOptions: { nodes: 20_000, maxMs: 2000 },
      analyseOnStart: false, maintenanceOnStart: false,
    };
    const H = await createRealServices(deps);
    await db.run('UPDATE player_profile SET device_budgets = ? WHERE id = 1', [JSON.stringify({ ...(await H.services.training.calibration.runBenchmark()), perMode: SMALL })]);
    return { H, db, time };
  }

  const TC = { initialSec: 900, incrementSec: 10, preset: '15+10' } as const;
  const openRuns = async (db: Db) => Number((await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM calibration_runs WHERE completed_at IS NULL'))!.c);

  /** Plays a real standard Sparring game: `moves` legal moves by the player (the first legal move each time), then resigns. */
  async function playSparring(s: AppServices, moves: number): Promise<string> {
    let g = await s.gameService.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_CLUB_PLUS', engineStrengthCap: 2100, playerColor: 'WHITE', timeControl: TC });
    for (let i = 0; i < moves && g.status === 'ACTIVE'; i++) {
      const uci = legalUciMoves(g.fen)[0]!;
      g = (await s.gameService.commitMove({ gameId: g.id, uci, clientMoveId: `${g.id}-${i}`, clientTimeSpentMs: 1000 })).game;
    }
    if (g.status === 'ACTIVE') await s.gameService.resign(g.id);
    return g.id;
  }

  it('a brand-new player has no readiness number (not a misleading 100)', async () => {
    const { H } = await boot();
    expect((await H.services.analytics.warRoom(90)).readiness).toBeNull();
  });

  it('D-29 day one: the plan is available at once on a provisional rating, and the 30-day baseline starts with the first plan day', async () => {
    const { H, time } = await boot();
    const s = H.services;
    expect(await s.training.calibration.status()).toMatchObject({
      provisional: true, rating: 1608, seedRating: 1608, calibratedRating: null, assessmentGamesPlayed: 0, assessmentGamesRequired: 4,
      levelCheckDone: false, levelCheckSkipped: false, baselineStartedAt: null,
    });
    const plan = await s.plans.today();
    expect(plan.restDay || plan.steps.length > 0).toBe(true); // a plan exists without any level check
    const started = (await s.training.calibration.status()).baselineStartedAt;
    expect(started).toBe(time.nowIso());
    time.advance(2 * 86_400_000);
    await s.plans.today();
    expect((await s.training.calibration.status()).baselineStartedAt).toBe(started); // never moves
    H.dispose();
  });

  it('the Level check is optional and short: speed test + puzzles; it can be skipped; the result blends with the seed', async () => {
    const { H, db } = await boot();
    const s = H.services;
    await insertPuzzles(db, 40, { rating: (i) => 1800 + (i % 50) });
    expect((await s.training.calibration.skip()).levelCheckSkipped).toBe(true);
    expect((await s.training.calibration.skip()).levelCheckSkipped).toBe(true); // idempotent
    const set = await s.training.calibration.puzzleTest();
    expect(set.length).toBeLessThanOrEqual(18);
    expect(set.length).toBeGreaterThan(10);
    const st = await s.training.calibration.submitPuzzleTest(set.map((p) => ({ puzzleId: p.id, uciLine: ['h5f7'], timeMs: 1000 })));
    expect(st).toMatchObject({ puzzleTestDone: true, levelCheckDone: false });
    const done = await s.training.calibration.complete();
    expect(done).toMatchObject({ levelCheckDone: true, provisional: true }); // still provisional: no games yet
    expect(done.puzzleRating).toBeGreaterThan(1800); // all solved at ~1800+
    expect(done.rating).toBeGreaterThan(1608);
    expect(done.rating).toBeLessThan((1608 + done.puzzleRating!) / 2); // the seed outweighs the puzzle result 2:1
    expect(await openRuns(db)).toBe(0);
    H.dispose();
  }, 60000);

  it('the first real Sparring games refine the rating; a quick resign does not count; after four the rating is no longer provisional', async () => {
    const { H, db } = await boot();
    const s = H.services;
    await playSparring(s, 3); // abandoned after 3 moves: resigned too early to count
    expect(await s.training.calibration.status()).toMatchObject({ assessmentGamesPlayed: 0, provisional: true, calibratedRating: null, rating: 1608 });
    await playSparring(s, 10);
    const one = await s.training.calibration.status();
    expect(one.assessmentGamesPlayed).toBe(1);
    expect(one.provisional).toBe(true);
    expect(one.calibratedRating).not.toBeNull(); // refined from the first real game (the rating moved off the seed)
    expect(one.rating).toBe(one.calibratedRating);
    // (Real games take ~25 s each with the Node engine: three more are written as finished rows.)
    for (let i = 2; i <= 4; i++) await insertSparringGame(db, { id: `extra${i}`, at: new Date(Date.now() + i * 1000).toISOString(), result: '1/2-1/2' });
    const four = await s.training.calibration.status();
    expect(four).toMatchObject({ assessmentGamesPlayed: 4, provisional: false });
    H.dispose();
  }, 120000);

  it('audit P2: a failed createGame leaves no calibration run behind', async () => {
    const { H, db } = await boot();
    const s = H.services;
    await s.gameService.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_CLUB_PLUS', engineStrengthCap: 2100, playerColor: 'WHITE', timeControl: TC });
    await expect(s.gameService.createGame({ mode: 'CALIBRATION', engineProfile: 'LADDER_SPARRING_HUMANLIKE', engineStrengthCap: 1608, playerColor: 'WHITE', timeControl: TC })).rejects.toThrow(/already active/i);
    expect(await openRuns(db)).toBe(0); // before the fix a run was opened first and stayed behind
    H.dispose();
  }, 60000);

  it('audit P2: two quick taps (Promise.all) create one game and ONE open run, and the run is not immortal', async () => {
    const { H, db, time } = await boot();
    const s = H.services;
    const mk = () => s.gameService.createGame({ mode: 'CALIBRATION', engineProfile: 'LADDER_SPARRING_HUMANLIKE', engineStrengthCap: 1608, playerColor: 'WHITE', timeControl: TC });
    const res = await Promise.allSettled([mk(), mk()]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await openRuns(db)).toBe(1);
    const game = (res.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>).value;
    await s.gameService.resign(game.id);
    expect(await openRuns(db)).toBe(1); // the game was recorded in that single run
    // finishing the run closes it, and the monthly re-calibration is not blocked
    await s.training.calibration.complete();
    expect(await openRuns(db)).toBe(0);
    time.advance(31 * 86_400_000);
    expect((await s.analytics.maintenance()).monthly).toMatchObject({ ran: true });
    H.dispose();
  }, 60000);

  it('audit P2, MONTHLY branch: after the first level check a calibration game opens ONE monthly run; stale duplicates and empty orphans are cleaned up', async () => {
    const { H, db, time } = await boot();
    const s = H.services;
    await insertPuzzles(db, 30, { rating: () => 1600 });
    await s.training.calibration.submitPuzzleTest((await s.training.calibration.puzzleTest()).map((p) => ({ puzzleId: p.id, uciLine: ['h5f7'], timeMs: 1 })));
    await s.training.calibration.complete();
    const g = await s.gameService.createGame({ mode: 'CALIBRATION', engineProfile: 'LADDER_SPARRING_HUMANLIKE', engineStrengthCap: 1608, playerColor: 'WHITE', timeControl: TC });
    expect(await db.get<{ run_type: string }>('SELECT run_type FROM calibration_runs WHERE completed_at IS NULL')).toMatchObject({ run_type: 'MONTHLY' });
    await s.gameService.resign(g.id);
    // a duplicate left behind by an older build is merged, not left to block the month
    await db.run("INSERT INTO calibration_runs (id, run_type) VALUES ('dup', 'MONTHLY')");
    expect(await openRuns(db)).toBe(2);
    await s.training.calibration.start('MONTHLY');
    expect(await openRuns(db)).toBe(1);
    expect(JSON.parse((await db.get<{ assessment_game_ids: string }>('SELECT assessment_game_ids FROM calibration_runs WHERE completed_at IS NULL'))!.assessment_game_ids)).toEqual([g.id]);
    // an empty orphan (no games, nothing recorded) does not block the monthly re-calibration
    await s.training.calibration.complete();
    await db.run("INSERT INTO calibration_runs (id, run_type) VALUES ('orphan', 'MONTHLY')");
    time.advance(31 * 86_400_000);
    expect((await s.analytics.maintenance()).monthly).toMatchObject({ ran: true });
    expect(await openRuns(db)).toBe(0);
    H.dispose();
  }, 60000);

  it('audit P3: after a monthly run with fewer than four games a calibrated player is not asked to "play assessment game N"', async () => {
    const { H, db, time } = await boot();
    const s = H.services;
    await insertPuzzles(db, 30, { rating: () => 1600 });
    await s.training.calibration.submitPuzzleTest((await s.training.calibration.puzzleTest()).map((p) => ({ puzzleId: p.id, uciLine: ['h5f7'], timeMs: 1 })));
    await s.training.calibration.complete();
    time.advance(31 * 86_400_000);
    await insertSparringGame(db, { id: 'only', at: time.nowIso(), result: '1-0' });
    expect((await s.analytics.maintenance()).monthly).toMatchObject({ ran: true, gamesUsed: 0 });
    const st = await s.training.calibration.status();
    expect(st.levelCheckDone).toBe(true);
    expect(st.assessmentGamesPlayed).toBe(1); // counted from real Sparring games, not from the monthly run's game list
    expect(await openRuns(db)).toBe(0);
    H.dispose();
  }, 60000);

  it('Repeat rounds: a round can be started AND played (puzzles come from the set, the count moves, the rating does not)', async () => {
    const { H, db } = await boot();
    const s = H.services;
    await insertPuzzles(db, 320, { rating: (i) => 1550 + (i % 100) });
    const wp = s.training.woodpecker;
    expect((await wp.state()).status).toBeUndefined(); // no set yet
    expect(await s.training.tactics.nextPuzzle('ROUND')).toBeNull();
    await wp.createSet(300);
    expect(await wp.state()).toMatchObject({ status: 'DRAFT', locked: false, attempted: 0 });
    expect(await s.training.tactics.nextPuzzle('ROUND')).toBeNull(); // nothing to solve before round 1 starts
    await wp.startCycle();
    expect(await wp.state()).toMatchObject({ status: 'ACTIVE', cycle: 1, locked: true, size: 300, attempted: 0, solved: 0 });
    const ratingBefore = await s.training.tactics.rating();
    const p = (await s.training.tactics.nextPuzzle('ROUND'))!;
    expect(p).toBeTruthy();
    // The scholar's-mate test puzzle: the setup move is auto-played; a right answer counts, rating stays put.
    const r = await s.training.tactics.submit(p.id, ['h5f7'], 1000).catch((e: unknown) => e);
    expect((r as { correct?: boolean }).correct).toBe(true);
    expect(await wp.state()).toMatchObject({ attempted: 1, solved: 1, status: 'ACTIVE' });
    expect(await s.training.tactics.rating()).toBe(ratingBefore);
    const p2 = (await s.training.tactics.nextPuzzle('ROUND'))!;
    expect(p2.id).not.toBe(p.id); // the next unattempted one
    // A wrong answer still counts as tried and lands in the missed set.
    const w = (await s.training.tactics.submit(p2.id, ['e2e4'], 500)) as { correct: boolean };
    expect(w.correct).toBe(false);
    expect(await wp.state()).toMatchObject({ attempted: 2, solved: 1 });
    expect((await s.training.tactics.failedPuzzles()).map((x) => x.id)).toContain(p2.id);
    H.dispose();
  }, 60000);

  it('a double submit on Repeat rounds says so in words (no raw database error) and counts once', async () => {
    const { H, db } = await boot();
    const s = H.services;
    await insertPuzzles(db, 320, { rating: (i) => 1550 + (i % 100) });
    await s.training.woodpecker.createSet(300);
    await s.training.woodpecker.startCycle();
    const p = (await s.training.tactics.nextPuzzle('ROUND'))!;
    await s.training.tactics.submit(p.id, ['h5f7'], 1000);
    const again = await s.training.tactics.submit(p.id, ['h5f7'], 1000).catch((e: unknown) => e as Error);
    expect(again).toBeInstanceOf(Error);
    expect((again as Error).message).toMatch(/already answered this puzzle in this round/);
    expect((again as Error).message).not.toMatch(/UNIQUE|constraint|sqlite/i);
    expect(await s.training.woodpecker.state()).toMatchObject({ attempted: 1, solved: 1 });
    // two taps at the same moment on the next puzzle: one counts, the other gets the same plain message
    const p2 = (await s.training.tactics.nextPuzzle('ROUND'))!;
    const both = await Promise.allSettled([s.training.tactics.submit(p2.id, ['h5f7'], 1), s.training.tactics.submit(p2.id, ['h5f7'], 1)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = both.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String((rejected.reason as Error).message)).toMatch(/already answered this puzzle in this round/);
    expect(await s.training.woodpecker.state()).toMatchObject({ attempted: 2, solved: 2 });
    H.dispose();
  }, 60000);
});
