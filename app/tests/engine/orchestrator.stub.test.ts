import { Orchestrator, raceTablebase, effectiveUciElo, depthForElo, nearestExplorerBand } from '../../src/engine/orchestrator';
import { playUci, positionKey } from '../../src/domain/drawRules';
import type { MoveRequest, TablebasePort, ExplorerPort } from '../../src/shared/ports';
import type { PvLine } from '../../src/shared/types';
import { StubEngine, line } from './helpers';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const req = (fen: string, profile: MoveRequest['profile'], extra: Partial<MoveRequest> = {}): MoveRequest =>
  ({ fen, profile, mode: 'SPARRING', history: [fen], ...extra });

describe('Practical Nightmare (§3.3)', () => {
  const afterE4 = positionKey(playUci(START, 'e2e4'));
  const afterD4 = positionKey(playUci(START, 'd2d4'));

  it('picks the sound candidate whose resulting position has the higher PCI', async () => {
    const eng = new StubEngine((key) => {
      if (key === positionKey(START)) return [line('e2e4', 30, 1), line('d2d4', 25, 2), line('g1f3', -50, 3)];
      if (key === afterE4) return [line('e7e5', -30, 1), line('c7c5', -32, 2), line('e7e6', -35, 3)]; // flat → low narrowness
      if (key === afterD4) return [line('d7d5', -25, 1), line('g8f6', -400, 2), line('e7e6', -420, 3)]; // only-move → narrow
      throw new Error('unexpected ' + key);
    });
    const o = new Orchestrator({ engine: eng, budgets: { perMode: { NIGHTMARE: { depth: 20 } }, threads: 1, hashMb: 16, lc0Enabled: false, measuredAt: '' } });
    const d = await o.chooseMove(req(START, 'PRACTICAL_NIGHTMARE'));
    expect(d.uci).toBe('d2d4');
    expect(d.analysis?.lines[0]?.moves[0]).toBe('e2e4');
    // root + per candidate: pci shallow, pci deep, trap shallow (d6≠d8), trap deep (d18≠d20)
    expect(eng.calls.length).toBe(1 + 2 * 4);
    expect(eng.calls[0]!.limits).toMatchObject({ multiPv: 5, depth: 20 });
    expect(eng.calls.every((c) => c.options.UCI_LimitStrength === false)).toBe(true);
  });

  it('plays m1 immediately when only one move is sound', async () => {
    const eng = new StubEngine(() => [line('e2e4', 60, 1), line('d2d4', 20, 2), line('c2c4', 15, 3)]);
    const o = new Orchestrator({ engine: eng });
    const d = await o.chooseMove(req(START, 'PRACTICAL_NIGHTMARE'));
    expect(d.uci).toBe('e2e4');
    expect(eng.calls).toHaveLength(1);
  });

  it('trap gap rewards a move whose natural shallow reply is refuted deep', async () => {
    const eng = new StubEngine((key, limits) => {
      if (key === positionKey(START)) return [line('e2e4', 30, 1), line('d2d4', 30, 2)];
      if (key === afterE4) return [line('e7e5', -30, 1), line('c7c5', -31, 2)];
      if (key === afterD4) {
        if ((limits.depth ?? 0) <= 6) return [line('g8f6', -30, 1)]; // tempting shallow reply
        return [line('d7d5', -30, 1), line('e7e6', -31, 2), line('c7c6', -32, 3), line('b8c6', -33, 4), line('g8f6', -300, 5)];
      }
      throw new Error('unexpected');
    });
    const d = await new Orchestrator({ engine: eng }).chooseMove(req(START, 'PRACTICAL_NIGHTMARE'));
    expect(d.uci).toBe('d2d4');
  });

  it('explorer human-error term is optional and never blocks', async () => {
    const hang: ExplorerPort = { lookup: () => new Promise(() => {}) };
    const eng = new StubEngine((key) => key === positionKey(START)
      ? [line('e2e4', 30, 1), line('d2d4', 30, 2)] : [line('e7e5', 0, 1), line('d7d5', 0, 2)]);
    const t = Date.now();
    const d = await new Orchestrator({ engine: eng, explorer: hang, config: { explorerTimeoutMs: 50 } }).chooseMove(req(START, 'PRACTICAL_NIGHTMARE'));
    expect(['e2e4', 'd2d4']).toContain(d.uci);
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it('explorer term can decide between otherwise equal candidates', async () => {
    const explorer: ExplorerPort = {
      lookup: async (_db, fen) => (positionKey(fen) === afterD4
        ? { moves: [{ uci: 'd7d5', san: 'd5', white: 10, draws: 5, black: 5 }], white: 40, draws: 30, black: 30, fromCache: true }
        : { moves: [{ uci: 'e7e5', san: 'e5', white: 40, draws: 30, black: 30 }], white: 40, draws: 30, black: 30, fromCache: true }),
    };
    const eng = new StubEngine((key) => key === positionKey(START)
      ? [line('e2e4', 30, 1), line('d2d4', 30, 2)]
      : key === afterE4 ? [line('e7e5', 0, 1), line('c7c5', 0, 2)] : [line('d7d5', 0, 1), line('g8f6', 0, 2)]);
    const d = await new Orchestrator({ engine: eng, explorer }).chooseMove(req(START, 'PRACTICAL_NIGHTMARE'));
    expect(d.uci).toBe('d2d4'); // 80% of humans miss d5 vs 0% missing e5
  });

  it('strength cap scales depths (step 6)', async () => {
    const eng = new StubEngine(() => [line('e2e4', 30, 1), line('d2d4', 29, 2)]);
    await new Orchestrator({ engine: eng }).chooseMove(req(START, 'PRACTICAL_NIGHTMARE', { strengthCap: 1600 }));
    expect(eng.calls[0]!.limits.depth).toBe(depthForElo(1600));
    expect(Math.max(...eng.calls.map((c) => c.limits.depth ?? 0))).toBeLessThanOrEqual(depthForElo(1600));
  });
});

describe('draw avoidance (§3.9)', () => {
  const shuffle = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1'];
  const hist = [START];
  for (const m of shuffle) hist.push(playUci(hist[hist.length - 1]!, m));
  const cur = hist[hist.length - 1]!; // black to move; f6g8 would make the start position appear a 3rd time

  const run = async (lines: PvLine[], profile: MoveRequest['profile'] = 'LADDER_MASTER') => {
    const eng = new StubEngine(() => lines);
    const d = await new Orchestrator({ engine: eng }).chooseMove({ fen: cur, profile, mode: 'SPARRING', history: hist });
    return { d, eng };
  };

  it('declines a threefold when ahead and an alternative is within maxSacrificeCp', async () => {
    const { d, eng } = await run([line('f6g8', 100, 1), line('e7e5', 90, 2), line('d7d5', 20, 3)]);
    expect(d.uci).toBe('e7e5');
    expect(eng.calls[1]!.limits.multiPv).toBe(4); // re-searched with MultiPV for alternatives
  });
  it('accepts the repetition when not ahead by minEvalCp', async () => {
    expect((await run([line('f6g8', 30, 1), line('e7e5', 25, 2)])).d.uci).toBe('f6g8');
  });
  it('accepts the repetition when the alternative costs more than maxSacrificeCp', async () => {
    expect((await run([line('f6g8', 100, 1), line('e7e5', 70, 2)])).d.uci).toBe('f6g8');
  });
  it('applies to Club+ and Hard, not to Sparring', async () => {
    const ls = [line('f6g8', 100, 1), line('e7e5', 95, 2)];
    expect((await run(ls, 'LADDER_CLUB_PLUS')).d.uci).toBe('e7e5');
    expect((await run(ls, 'LADDER_HARD_APEX')).d.uci).toBe('e7e5');
    expect((await run(ls, 'LADDER_SPARRING_HUMANLIKE')).d.uci).toBe('f6g8');
  });
  it('also declines a move that ALLOWS the opponent to complete a threefold', async () => {
    const h = hist.slice(0, -1); const c = h[h.length - 1]!; // white to move; f3g1 lets black play f6g8 (3rd)
    const eng = new StubEngine(() => [line('f3g1', 100, 1), line('e2e4', 95, 2)]);
    const d = await new Orchestrator({ engine: eng }).chooseMove({ fen: c, profile: 'LADDER_MASTER', mode: 'SPARRING', history: h });
    expect(d.uci).toBe('e2e4');
  });
});

describe('non-blocking tablebase (§3.9)', () => {
  const KQK = '8/8/8/4k3/8/8/8/3QK3 w - - 0 1';
  const eng = () => new StubEngine(() => [line('d1d4', 900, 1)]);

  it('raceTablebase returns null after the default 1.5 s, never later', async () => {
    const never: TablebasePort = { probe: () => new Promise(() => {}) };
    const t = Date.now();
    expect(await raceTablebase(never, KQK)).toBeNull();
    const el = Date.now() - t;
    expect(el).toBeGreaterThanOrEqual(1400);
    expect(el).toBeLessThan(1900);
  });
  it('raceTablebase swallows errors', async () => {
    expect(await raceTablebase({ probe: async () => { throw new Error('429'); } }, KQK, 100)).toBeNull();
  });
  it('Hard plays the tablebase move when it arrives in time', async () => {
    const tb: TablebasePort = { probe: async () => ({ wdl: 2, dtz: 19, bestMoves: ['d1d3'], category: 'win' }) };
    const d = await new Orchestrator({ engine: eng(), tablebase: tb }).chooseMove({ fen: KQK, profile: 'LADDER_HARD_APEX', mode: 'SPARRING', history: [KQK] });
    expect(d.uci).toBe('d1d3');
  });
  it('Hard falls back to its own search when the probe is slow', async () => {
    const slow: TablebasePort = { probe: () => new Promise((r) => setTimeout(() => r({ wdl: 2, dtz: 1, bestMoves: ['d1d3'], category: 'win' }), 5000)) };
    const t = Date.now();
    const d = await new Orchestrator({ engine: eng(), tablebase: slow, config: { tablebaseTimeoutMs: 200 } })
      .chooseMove({ fen: KQK, profile: 'LADDER_HARD_APEX', mode: 'SPARRING', history: [KQK] });
    expect(d.uci).toBe('d1d4');
    expect(Date.now() - t).toBeLessThan(1000);
  });
  it('is not probed with more than 7 pieces', async () => {
    let probed = false;
    const tb: TablebasePort = { probe: async () => { probed = true; return null; } };
    await new Orchestrator({ engine: new StubEngine(() => [line('e2e4', 20, 1)]), tablebase: tb })
      .chooseMove({ fen: START, profile: 'LADDER_HARD_APEX', mode: 'SPARRING', history: [START] });
    expect(probed).toBe(false);
  });
});

describe('profiles & caps (stub)', () => {
  it('clamps UCI_Elo to Stockfish 19 range [1320, 3190]', () => {
    expect(effectiveUciElo(800)).toBe(1320);
    expect(effectiveUciElo(1608)).toBe(1608);
    expect(effectiveUciElo(4000)).toBe(3190);
    expect(effectiveUciElo(1320)).toBe(1320);
    expect(effectiveUciElo(3190)).toBe(3190);
    expect(effectiveUciElo(Number.NaN)).toBe(2000); // corrupt cap: strong fallback, never NaN and never the 1320 floor
    expect(effectiveUciElo(Number.POSITIVE_INFINITY)).toBe(2000);
    expect(nearestExplorerBand(1608)).toBe(1600);
  });
  it('Sparring uses UCI_LimitStrength + UCI_Elo and the engine bestmove (not PV1)', async () => {
    const eng = new StubEngine(() => ({ lines: [line('e2e4', 30, 1), line('a2a3', -10, 2)], bestMove: 'a2a3' }));
    const d = await new Orchestrator({ engine: eng }).chooseMove(req(START, 'LADDER_SPARRING_HUMANLIKE', { strengthCap: 1000 }));
    expect(d).toMatchObject({ uci: 'a2a3', impl: 'STOCKFISH_LIMITED' });
    expect(eng.calls[0]!.options).toEqual({ UCI_LimitStrength: true, UCI_Elo: 1320 });
  });
  it('Club+ default cap = player + 500 (D-27)', async () => {
    const eng = new StubEngine(() => [line('e2e4', 30, 1)]);
    await new Orchestrator({ engine: eng }).chooseMove(req(START, 'LADDER_CLUB_PLUS'));
    expect(eng.calls[0]!.options).toEqual({ UCI_LimitStrength: true, UCI_Elo: 2108 });
  });
  it('Lc0 used for Sparring/Boa only when enabled; illegal or failing Lc0 falls back', async () => {
    const budgets = { perMode: {}, threads: 1, hashMb: 16, lc0Enabled: true, measuredAt: '' };
    const lc0 = { chooseMove: vi.fn(async (_f: string, o: { style: string }) => (o.style === 'MAIA' ? 'g1f3' : 'b1c3')) };
    const eng = new StubEngine(() => [line('e2e4', 30, 1)]);
    const o = new Orchestrator({ engine: eng, lc0, budgets });
    expect(await o.chooseMove(req(START, 'LADDER_SPARRING_HUMANLIKE'))).toMatchObject({ uci: 'g1f3', impl: 'LC0_MAIA' });
    expect(await o.chooseMove(req(START, 'BOA'))).toMatchObject({ uci: 'b1c3', impl: 'LC0' });
    const off = new Orchestrator({ engine: eng, lc0, budgets: { ...budgets, lc0Enabled: false } });
    expect((await off.chooseMove(req(START, 'LADDER_SPARRING_HUMANLIKE'))).impl).toBe('STOCKFISH_LIMITED');
    const bad = new Orchestrator({ engine: eng, lc0: { chooseMove: async () => 'e2e5' }, budgets });
    expect((await bad.chooseMove(req(START, 'LADDER_SPARRING_HUMANLIKE'))).impl).toBe('STOCKFISH_LIMITED');
  });
  it('Boa (Stockfish) prefers a quiet move within the margin', async () => {
    const fen = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const eng = new StubEngine(() => [line('e4d5', 40, 1), line('b1c3', 30, 2), line('g1f3', 0, 3)]);
    const d = await new Orchestrator({ engine: eng }).chooseMove(req(fen, 'BOA'));
    expect(d.uci).toBe('b1c3');
    expect(eng.calls[0]!.limits.multiPv).toBe(3);
  });
  it('per-move time never exceeds remainingMs / 30', async () => {
    const eng = new StubEngine(() => [line('e2e4', 30, 1)]);
    await new Orchestrator({ engine: eng }).chooseMove(req(START, 'LADDER_HARD_APEX', { remainingMs: 30_000 }));
    expect(eng.calls[0]!.limits.movetimeMs).toBe(1000);
  });
  it('limited profiles search up to 2 s, Master up to 1.5 s, Apex the full device budget (D-27)', async () => {
    const budgets = { perMode: { SPARRING: { depth: 20, movetimeMs: 4000 } }, threads: 1, hashMb: 16, lc0Enabled: false, measuredAt: '' };
    const eng = new StubEngine(() => [line('e2e4', 30, 1)]);
    const o = new Orchestrator({ engine: eng, budgets });
    expect(o.limitsFor(req(START, 'LADDER_CLUB_PLUS'))).toMatchObject({ movetimeMs: 2000, depth: 20 });
    expect(o.limitsFor(req(START, 'LADDER_MASTER'))).toMatchObject({ movetimeMs: 1500, depth: 16 });
    expect(o.limitsFor(req(START, 'LADDER_HARD_APEX'))).toMatchObject({ movetimeMs: 4000, depth: 20 });
  });
  it('the clock still wins: a nearly flagged engine never thinks longer than 1/30 of its time, floor 100 ms', async () => {
    const o = new Orchestrator({ engine: new StubEngine(() => [line('e2e4', 30, 1)]) });
    expect(o.limitsFor(req(START, 'LADDER_HARD_APEX', { remainingMs: 3_000 })).movetimeMs).toBe(100);
    expect(o.limitsFor(req(START, 'LADDER_CLUB_PLUS', { remainingMs: 900_000 })).movetimeMs).toBe(2000); // 15+10 start: full 2 s
    expect(o.limitsFor(req(START, 'LADDER_CLUB_PLUS', { remainingMs: 0 })).movetimeMs).toBe(100);
  });
  it('a NaN strength cap never reaches the engine as NaN', async () => {
    const eng = new StubEngine(() => [line('e2e4', 30, 1)]);
    await new Orchestrator({ engine: eng }).chooseMove(req(START, 'LADDER_CLUB_PLUS', { strengthCap: Number.NaN }));
    expect(eng.calls[0]!.options).toEqual({ UCI_LimitStrength: true, UCI_Elo: 2000 });
  });
  it('rejects terminal positions and non-engine profiles', async () => {
    const o = new Orchestrator({ engine: new StubEngine(() => []) });
    await expect(o.chooseMove(req('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', 'LADDER_MASTER'))).rejects.toThrow(/no legal moves/);
    await expect(o.chooseMove(req(START, 'HUMAN_OPPONENT'))).rejects.toThrow(/not engine-driven/);
  });
});
