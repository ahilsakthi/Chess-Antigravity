// M-7: the Novelty Lab runs as a paginated, cancellable background job that never blocks the caller.
import { NoveltyJobs, type NoveltyJobDeps } from '../../src/integration/noveltyJobs';
import { createBackgroundJobs, type JobNotifier } from '../../src/integration/backgroundJobs';
import type { AnalysisProvider, ExplorerPort } from '../../src/shared/ports';
import { freshDb } from '../shared/testDb';
import { FakeTime } from '../training/helpers';
import { deferred } from '../lichess/helpers';

const flat: AnalysisProvider = { async analyse(fen) { return { fen, depth: 10, engine: 'STOCKFISH_WASM', lines: [{ moves: ['a2a3'], cp: 0, mate: null, depth: 10, multipv: 1 }] }; } };
const explorer: ExplorerPort = {
  async lookup(_d, fen) {
    const { positionFromFen } = await import('../../src/domain/featureExtractor');
    const { makeUci } = await import('chessops/util');
    const legal: string[] = [];
    for (const [from, dests] of positionFromFen(fen).allDests()) for (const to of dests) legal.push(makeUci({ from, to }));
    legal.sort();
    return { moves: legal.slice(0, 2).map((u, i) => ({ uci: u, san: u, white: 30 - i * 5, draws: 0, black: 70 - i * 40 })), white: 0, draws: 0, black: 0, fromCache: false };
  },
};

async function make(over: Partial<NoveltyJobDeps> = {}) {
  const db = await freshDb();
  const d: NoveltyJobDeps = {
    db, time: new FakeTime(), explorer, analysis: flat, isOnline: async () => true, hasLichessToken: async () => true,
    budgets: () => undefined, scanOptions: { pageLookups: 3, maxLookups: 7 }, ...over,
  };
  return { job: new NoveltyJobs(d), d };
}

describe('NoveltyJobs', () => {
  it('start() returns RUNNING immediately; progress is pollable between pages; the result is DONE with the lines found', async () => {
    const gate = deferred<void>(); let pages = 0;
    const { job } = await make({ yieldFn: async () => { pages++; if (pages === 1) await gate.promise; } });
    const st = await job.start('C50');
    expect(st.state).toBe('RUNNING');
    // wait until page 1 has finished (condition, not a fixed delay: a loaded CI machine can be slow)
    for (let i = 0; i < 500 && pages < 1; i++) await new Promise((r) => setTimeout(r, 10));
    const mid = job.status();
    expect(mid.state).toBe('RUNNING'); // blocked in the yield after page 1: the caller was not blocked
    expect(mid.lookups).toBe(3);
    gate.resolve();
    const end = await job.wait();
    expect(end).toMatchObject({ state: 'DONE', lookups: 7, complete: false, message: expect.stringMatching(/lookup limit/) });
    expect(end.lines.length).toBeGreaterThan(0);
    expect(end.lines.every((l) => l.playerColor && l.scorePct > 60)).toBe(true);
  });

  it('a scan that exhausts the subtree inside the budget is complete', async () => {
    const { job } = await make({ scanOptions: { pageLookups: 3, maxLookups: 100 } });
    await job.start('C50');
    expect(await job.wait()).toMatchObject({ state: 'DONE', complete: true, message: null, lookups: 9 });
  });

  it('cancel() stops after the current lookup and keeps the partial lines', async () => {
    let job!: NoveltyJobs;
    const m = await make({ yieldFn: async () => { job.cancel(); } });
    job = m.job;
    await job.start('C50');
    const end = await job.wait();
    expect(end.state).toBe('CANCELLED');
    expect(end.lookups).toBeLessThanOrEqual(3);
    expect(end.message).toMatch(/Cancelled/);
  });

  it('a second start while running is refused; after it finishes a new scan can start', async () => {
    const gate = deferred<void>();
    const { job } = await make({ yieldFn: () => gate.promise });
    await job.start('C50');
    await expect(job.start('C50')).rejects.toThrow(/already running/);
    job.cancel(); gate.resolve();
    await job.wait();
    await expect(job.start('B12')).resolves.toMatchObject({ state: 'RUNNING' });
    job.cancel();
    await job.wait();
  });

  it('a live game that starts meanwhile stops the job before the next page (fair play), keeping partial lines', async () => {
    let pages = 0;
    const { job } = await make({ assertAnalysisAllowed: async () => { if (++pages > 1) throw new Error('The Novelty Lab is locked while a game is in progress (fair play)'); } });
    await job.start('C50');
    const end = await job.wait();
    expect(end).toMatchObject({ state: 'FAILED', message: expect.stringMatching(/locked/) });
  });

  it('refuses to start offline, signed out, or on a bad root; none of those leaves a job behind', async () => {
    await expect((await make({ isOnline: async () => false })).job.start('C50')).rejects.toThrow(/needs internet/);
    await expect((await make({ hasLichessToken: async () => false })).job.start('C50')).rejects.toThrow(/Sign in with Lichess/);
    await expect((await make({ explorer: null })).job.start('C50')).rejects.toThrow(/Sign in with Lichess/);
    const bad = await make();
    await expect(bad.job.start('1.e5')).rejects.toThrow(/not a legal move/);
    expect(bad.job.status().state).toBe('IDLE');
  });

  it('an Explorer that does not answer is reported as a failure, not as "no novelties"', async () => {
    const { job } = await make({ explorer: { lookup: async () => null } });
    await job.start('C50');
    expect(await job.wait()).toMatchObject({ state: 'FAILED', message: expect.stringMatching(/did not answer/) });
  });

  it('runs under the progress notification and the notification Cancel aborts it', async () => {
    const log: string[] = []; let cancel: () => void = () => undefined;
    const n: JobNotifier = {
      async ensureNotificationPermission() { log.push('permission'); }, async start() { log.push('start'); return true; }, async update() { log.push('update'); },
      async stop() { log.push('stop'); }, onCancelRequested(fn) { cancel = fn; return () => undefined; },
    };
    const jobs = createBackgroundJobs(n);
    let pages = 0;
    const { job } = await make({ jobs, yieldFn: async () => { if (++pages === 1) cancel(); } });
    await job.start('C50');
    const end = await job.wait();
    expect(end.state).toBe('CANCELLED');
    expect(log[0]).toBe('permission');
    expect(log).toContain('start');
    expect(log).toContain('update');
    expect(log.at(-1)).toBe('stop');
  });
});
