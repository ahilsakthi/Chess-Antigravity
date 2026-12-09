// PM review regressions on the REAL services (sql.js + Node Stockfish): flows a real player walks that the demo hides.
import { createNodeEngine } from '../../src/engine/nodeEngine';
import { EngineBridge } from '../../src/engine/engineBridge';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { createRealServices, type RealServicesDeps, type RealServicesHandle } from '../../src/integration/realServices';
import type { DeviceBudgets, UciEngine } from '../../src/shared/types';
import type { Db } from '../../src/shared/platform';
import { freshDb } from '../shared/testDb';
import { insertPuzzles } from '../training/helpers';
import { FakeTime, MemorySecretStore, seqIds } from '../data/helpers';

const SMALL: DeviceBudgets['perMode'] = {
  SPARRING: { depth: 6, movetimeMs: 200 }, ANALYSIS: { depth: 6 }, COACH_LIVE: { depth: 6 }, COACHING: { depth: 6, movetimeMs: 200 },
};

describe('PM review: real-services flows', () => {
  let eng: UciEngine;
  beforeAll(async () => { eng = await createNodeEngine(); }, 60000);
  afterAll(async () => { await eng.quit(); });

  async function boot(): Promise<{ H: RealServicesHandle; db: Db }> {
    const db = await freshDb();
    const time = new FakeTime();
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
    return { H, db };
  }

  it('a brand-new player has no readiness number (not a misleading 100)', async () => {
    const { H } = await boot();
    expect((await H.services.analytics.warRoom(90)).readiness).toBeNull();
  });

  it('level check: a finished assessment game counts, even though the screen never starts a run by hand', async () => {
    const { H, db } = await boot();
    const s = H.services;
    expect((await s.training.calibration.status()).assessmentGamesPlayed).toBe(0);
    const g = await s.gameService.createGame({
      mode: 'CALIBRATION', engineProfile: 'LADDER_SPARRING_HUMANLIKE', engineStrengthCap: 1608, playerColor: 'WHITE',
      timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' },
    });
    await s.gameService.resign(g.id);
    expect((await s.training.calibration.status()).assessmentGamesPlayed).toBe(1);
    for (let i = 2; i <= 4; i++) {
      const n = await s.gameService.createGame({
        mode: 'CALIBRATION', engineProfile: 'LADDER_SPARRING_HUMANLIKE', engineStrengthCap: 1608, playerColor: i % 2 ? 'BLACK' : 'WHITE',
        timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' },
      });
      await s.gameService.resign(n.id);
    }
    const st = await s.training.calibration.status();
    expect(st.assessmentGamesPlayed).toBe(4); // one run for all four games, not one per game
    expect(Number((await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM calibration_runs'))!.c)).toBe(1);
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
});
