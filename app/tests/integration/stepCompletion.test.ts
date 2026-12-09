// PM-08 on the REAL services: a plan step counts only when its work is finished; finishing is idempotent and survives a restart.
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { migrate } from '../../src/data/migrate';
import { createRealServices, type RealServicesDeps, type RealServicesHandle } from '../../src/integration/realServices';
import { pickTodaySession } from '../../src/domain/todaySession';
import { FakeTime, MemorySecretStore, seqIds } from '../data/helpers';
import { gameCountsAsFinished } from '../../src/ui/useStepCompletion';

async function boot(time: FakeTime) {
  const db = await openSqlJsDb();
  await migrate(db);
  const deps: RealServicesDeps = {
    db, engine: { async acquire() { throw new Error('no engine in this test'); } } as never, secrets: new MemorySecretStore(), time, ids: seqIds(`s${Math.random().toString(36).slice(2, 6)}`),
    http: { async request() { return { status: 404, headers: {}, body: '' }; } },
    connectivity: { isOnline: async () => false },
    openBytes: (b) => openSqlJsDb(b),
    timers: { setInterval: () => 1, clearInterval: () => undefined },
    benchmarkOptions: { nodes: 20_000, maxMs: 2000 },
    analyseOnStart: false, maintenanceOnStart: false,
  };
  const H: RealServicesHandle = await createRealServices(deps);
  return { H, db };
}

/** Finds a day with a normal (non-rest) plan: the test clock starts on a Saturday, so step forward until one appears. */
async function planDay(time: FakeTime, H: RealServicesHandle) {
  for (let i = 0; i < 8; i++) {
    const p = await H.services.plans.today();
    if (!p.restDay && p.steps.length > 0) return p;
    time.advance(86_400_000);
  }
  throw new Error('no plan day found');
}

describe('PM-08: plan steps tick only on finished work (real services)', () => {
  it('a fresh plan has nothing done; completeStep ticks exactly one step, twice is the same as once, and Today picks the next step', async () => {
    const time = new FakeTime();
    const { H } = await boot(time);
    const s = H.services;
    const p0 = await planDay(time, H);
    expect(p0.steps.every((x) => !x.done)).toBe(true);
    const first = p0.steps[0]!;
    const pick0 = pickTodaySession({ calibrated: true, restDay: false, steps: p0.steps, journalDue: 0, openingsDue: 0 });
    expect(pick0.stepKind).toBe(first.kind);

    const p1 = await s.plans.completeStep(first.kind);
    expect(p1.steps.filter((x) => x.done).map((x) => x.kind)).toEqual([first.kind]);
    const p2 = await s.plans.completeStep(first.kind); // same finish again
    expect(p2.steps.filter((x) => x.done)).toHaveLength(1);

    const pick1 = pickTodaySession({ calibrated: true, restDay: false, steps: p2.steps, journalDue: 0, openingsDue: 0 });
    expect(pick1.stepKind).toBe(p0.steps[1]!.kind); // the next-step pick moved on
  });

  it('finishing every step completes the day exactly once, and a repeat finish does not complete it again', async () => {
    const time = new FakeTime();
    const { H, db } = await boot(time);
    const s = H.services;
    const p = await planDay(time, H);
    for (const st of p.steps) await s.plans.completeStep(st.kind);
    const after = await s.plans.today();
    expect(after.steps.every((x) => x.done)).toBe(true);
    const rows = await db.all<{ completed: number }>('SELECT completed FROM training_sessions WHERE session_date = ?', [after.date]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.completed).toBe(1);
    await s.plans.completeStep(p.steps[0]!.kind);
    expect(await db.all('SELECT 1 FROM training_sessions WHERE session_date = ?', [after.date])).toHaveLength(1);
  });
});

describe('PM-08: what counts as a finished game', () => {
  const mv = (side: string, n: number) => Array.from({ length: n }, () => ({ side }));
  it('needs COMPLETED; an early resignation does not count, a late one does, a checkmate always does', () => {
    expect(gameCountsAsFinished({ status: 'ACTIVE', moves: mv('WHITE', 30), playerColor: 'WHITE' })).toBe(false);
    expect(gameCountsAsFinished({ status: 'COMPLETED', terminationReason: 'RESIGNATION', moves: mv('WHITE', 3), playerColor: 'WHITE' })).toBe(false);
    expect(gameCountsAsFinished({ status: 'COMPLETED', terminationReason: 'RESIGNATION', moves: mv('WHITE', 10), playerColor: 'WHITE' })).toBe(true);
    expect(gameCountsAsFinished({ status: 'COMPLETED', terminationReason: 'CHECKMATE', moves: mv('WHITE', 4), playerColor: 'WHITE' })).toBe(true);
  });
});
