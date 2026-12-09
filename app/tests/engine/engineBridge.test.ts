import { EngineBridge } from '../../src/engine/engineBridge';
import { createNodeEngine } from '../../src/engine/nodeEngine';
import type { UciEngine } from '../../src/shared/types';
import { StubUci } from './helpers';

const FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';

describe('EngineBridge (stub engines)', () => {
  it('prefers native', async () => {
    const n = new StubUci('STOCKFISH_NATIVE'), w = new StubUci('STOCKFISH_WASM');
    const b = new EngineBridge({ native: async () => n, wasm: async () => w });
    const r = await b.analyse(FEN, { depth: 5 });
    expect(r.engine).toBe('STOCKFISH_NATIVE');
    expect(b.currentImpl).toBe('STOCKFISH_NATIVE');
    expect(w.analyses).toHaveLength(0);
  });

  it('falls back to WASM when native init fails', async () => {
    const w = new StubUci('STOCKFISH_WASM');
    const seen: unknown[] = [];
    const b = new EngineBridge({ native: async () => { throw new Error('no .so'); }, wasm: async () => w, onFallback: (i) => seen.push(i.from) });
    expect((await b.analyse(FEN, { depth: 5 })).engine).toBe('STOCKFISH_WASM');
    expect(b.currentImpl).toBe('STOCKFISH_WASM');
    expect(seen).toEqual(['NATIVE_INIT']);
  });

  it('plain analyse() runs at full strength even after a strength-limited game search', async () => {
    const w = new StubUci('STOCKFISH_WASM');
    const b = new EngineBridge({ wasm: async () => w });
    await b.analyseWith(FEN, { depth: 4 }, { UCI_LimitStrength: true, UCI_Elo: 1500 });
    expect(w.options.filter(([k]) => k === 'UCI_LimitStrength').at(-1)?.[1]).toBe(true);
    await b.analyse(FEN, { depth: 4 });
    expect(w.options.filter(([k]) => k === 'UCI_LimitStrength').at(-1)?.[1]).toBe(false);
  });

  it('crash mid-search → re-runs the same FEN/limits on WASM with remembered options, no game reset', async () => {
    const n = new StubUci('STOCKFISH_NATIVE'), w = new StubUci('STOCKFISH_WASM');
    n.failOnAnalyse = [2];
    const b = new EngineBridge({ native: async () => n, wasm: async () => w, options: { Hash: 64 } });
    await b.setOption('Threads', 3);
    await b.analyse(FEN, { depth: 4 });
    const r = await b.analyseWith(FEN, { depth: 9, multiPv: 3 }, { UCI_LimitStrength: true, UCI_Elo: 1500 });
    expect(r.engine).toBe('STOCKFISH_WASM');
    expect(w.analyses).toEqual([{ fen: FEN, limits: { depth: 9, multiPv: 3 } }]);
    expect(n.analyses[1]).toEqual({ fen: FEN, limits: { depth: 9, multiPv: 3 } });
    expect(Object.fromEntries(w.options)).toEqual({ Hash: 64, Threads: 3, UCI_LimitStrength: true, UCI_Elo: 1500 });
    expect(w.newGames).toBe(0);
    expect(n.quits).toBe(1);
    expect(b.failovers).toBe(1);
    // stays on WASM afterwards
    await b.analyse(FEN, { depth: 3 });
    expect(n.analyses).toHaveLength(2);
    expect(w.analyses).toHaveLength(2);
  });

  it('serialises searches in call order', async () => {
    const w = new StubUci('STOCKFISH_WASM'); w.delayMs = 20;
    const b = new EngineBridge({ wasm: async () => w });
    const fens = ['8/8/8/4k3/8/8/8/4K3 w - - 0 1', FEN, '4k3/8/8/8/8/8/8/4K2R w K - 0 1'];
    const rs = await Promise.all(fens.map((f) => b.analyse(f, { depth: 1 })));
    expect(rs.map((r) => r.fen)).toEqual(fens);
    expect(w.maxActive).toBe(1);
    expect(w.analyses.map((a) => a.fen)).toEqual(fens);
  });

  it('only re-sends options that changed', async () => {
    const w = new StubUci('STOCKFISH_WASM');
    const b = new EngineBridge({ wasm: async () => w });
    await b.analyseWith(FEN, { depth: 1 }, { UCI_LimitStrength: false });
    await b.analyseWith(FEN, { depth: 1 }, { UCI_LimitStrength: false });
    await b.analyseWith(FEN, { depth: 1 }, { UCI_LimitStrength: true, UCI_Elo: 1400 });
    expect(w.options).toEqual([['UCI_LimitStrength', false], ['UCI_LimitStrength', true], ['UCI_Elo', 1400]]);
  });

  it('propagates the error when WASM also fails twice', async () => {
    const w = new StubUci('STOCKFISH_WASM'); w.failOnAnalyse = [1, 2];
    const b = new EngineBridge({ wasm: async () => w });
    await expect(b.analyse(FEN, { depth: 1 })).rejects.toThrow(/crashed/);
  });
});

describe('EngineBridge (real Stockfish processes)', () => {
  it('killing the "native" engine mid-search falls back to WASM with the same FEN', async () => {
    let nativeRaw: UciEngine | null = null;
    const b = new EngineBridge({
      native: async () => { nativeRaw = await createNodeEngine(); return { ...nativeRaw, impl: 'STOCKFISH_NATIVE' as const }; },
      wasm: () => createNodeEngine(),
    });
    try {
      await b.init();
      expect(b.currentImpl).toBe('STOCKFISH_NATIVE');
      const p = b.analyse(FEN, { depth: 40, movetimeMs: 1500 });
      await new Promise((r) => setTimeout(r, 300));
      await nativeRaw!.quit(); // simulate a native crash mid-search
      const r = await p;
      expect(r.fen).toBe(FEN);
      expect(r.engine).toBe('STOCKFISH_WASM');
      expect(r.lines[0]?.moves.length).toBeGreaterThan(0);
      expect(b.currentImpl).toBe('STOCKFISH_WASM');
    } finally { await b.quit(); }
  }, 60000);
});
