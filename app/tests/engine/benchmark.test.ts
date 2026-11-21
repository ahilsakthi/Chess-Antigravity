import { budgetsFromNps, hashForMemory, runBenchmark, LC0_MAX_MOVE_MS } from '../../src/engine/benchmark';
import { EngineBridge } from '../../src/engine/engineBridge';
import { createNodeEngine } from '../../src/engine/nodeEngine';
import type { TimeSource } from '../../src/shared/platform';
import { StubEngine, line } from './helpers';

function fakeTime(stepMs: number): TimeSource {
  let t = 0;
  return { nowMs: () => (t += stepMs) - stepMs, nowIso: () => '2026-11-21T00:00:00.000Z' };
}

describe('benchmark (§3.8, §3.9)', () => {
  it('computes NPS from a timed fixed-node search and derives budgets', async () => {
    const eng = new StubEngine(() => [line('e2e4', 20, 1)]);
    const b = await runBenchmark(eng, { nodes: 1_000_000, time: fakeTime(1000) });
    expect(eng.calls[0]!.limits).toMatchObject({ nodes: 1_000_000, multiPv: 1 });
    expect(b.benchmarkNps).toBe(1_000_000);
    expect(b.threads).toBe(1);
    expect(b.hashMb).toBe(32);
    expect(b.lc0Enabled).toBe(false);
    expect(b.perMode.COACH_LIVE?.movetimeMs).toBe(1500);
    expect(b.perMode.NIGHTMARE?.movetimeMs).toBeGreaterThan(b.perMode.SPARRING!.movetimeMs!);
    expect(b.measuredAt).toBe('2026-11-21T00:00:00.000Z');
  });
  it('faster phones get deeper budgets', () => {
    expect(budgetsFromNps(4_000_000).ANALYSIS!.depth!).toBeGreaterThan(budgetsFromNps(250_000).ANALYSIS!.depth!);
    expect(hashForMemory(8)).toBe(96);
  });
  it.each([
    [{ moveTimeMs: LC0_MAX_MOVE_MS, memoryOk: true }, true],
    [{ moveTimeMs: LC0_MAX_MOVE_MS + 1, memoryOk: true }, false],
    [{ moveTimeMs: 500, memoryOk: false }, false],
    [null, false],
  ])('lc0 switch rule %j → %s', async (probe, enabled) => {
    const b = await runBenchmark(new StubEngine(() => [line('e2e4', 0, 1)]), { time: fakeTime(10), lc0Probe: async () => probe });
    expect(b.lc0Enabled).toBe(enabled);
  });
  it('lc0 probe failure keeps Lc0 off', async () => {
    const b = await runBenchmark(new StubEngine(() => [line('e2e4', 0, 1)]), { time: fakeTime(10), lc0Probe: async () => { throw new Error('OOM'); } });
    expect(b.lc0Enabled).toBe(false);
  });
  it('runs against real Stockfish', async () => {
    const bridge = new EngineBridge({ wasm: () => createNodeEngine() });
    try {
      const b = await runBenchmark(bridge, { nodes: 200_000 });
      console.log('node lite-wasm NPS', b.benchmarkNps);
      expect(b.benchmarkNps).toBeGreaterThan(1000);
    } finally { await bridge.quit(); }
  }, 60000);
});
