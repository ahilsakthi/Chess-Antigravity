import { EngineBridge } from '../../src/engine/engineBridge';
import { createNodeEngine } from '../../src/engine/nodeEngine';
import { Orchestrator } from '../../src/engine/orchestrator';
import { legalUcis, positionFromFen } from '../../src/domain/drawRules';
import type { DeviceBudgets, EngineProfile } from '../../src/shared/types';

const FEN = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
const budgets: DeviceBudgets = {
  perMode: { SPARRING: { depth: 6, movetimeMs: 300 }, NIGHTMARE: { depth: 6, movetimeMs: 4000 } },
  threads: 1, hashMb: 16, lc0Enabled: false, measuredAt: new Date().toISOString(),
};

describe('Orchestrator with real Stockfish at small depth', () => {
  const bridge = new EngineBridge({ wasm: () => createNodeEngine(), options: { Hash: 16 } });
  const o = new Orchestrator({ engine: bridge, budgets });
  afterAll(async () => { await bridge.quit(); });
  const legal = legalUcis(positionFromFen(FEN));

  it.each<[EngineProfile, string]>([
    ['LADDER_SPARRING_HUMANLIKE', 'STOCKFISH_LIMITED'],
    ['LADDER_CLUB_PLUS', 'STOCKFISH_LIMITED'],
    ['LADDER_MASTER', 'STOCKFISH_WASM'],
    ['LADDER_HARD_APEX', 'STOCKFISH_WASM'],
    ['BOA', 'STOCKFISH_WASM'],
    ['PRACTICAL_NIGHTMARE', 'STOCKFISH_WASM'],
  ])('%s returns a legal move (impl %s)', async (profile, impl) => {
    const d = await o.chooseMove({ fen: FEN, profile, mode: 'SPARRING', history: [FEN], strengthCap: profile === 'LADDER_SPARRING_HUMANLIKE' ? 1200 : undefined });
    expect(legal).toContain(d.uci);
    expect(d.impl).toBe(impl);
    expect(d.analysis?.lines.length).toBeGreaterThan(0);
  }, 60000);

  it('UCI_Elo cap accepted by Stockfish 19 (below-minimum clamped to 1320)', async () => {
    const d = await o.chooseMove({ fen: FEN, profile: 'LADDER_SPARRING_HUMANLIKE', mode: 'SPARRING', history: [FEN], strengthCap: 900 });
    expect(legal).toContain(d.uci);
    expect(d.impl).toBe('STOCKFISH_LIMITED');
  }, 60000);
});
