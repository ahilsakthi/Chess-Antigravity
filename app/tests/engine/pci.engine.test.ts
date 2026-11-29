// BRD M1 gate (D-21, sponsor decision 29 Nov 2026): PCI >= 60 on sharp tactical FENs and < 25 on symmetrical opening FENs.
// The spec weights/formulas are unchanged; the sharpest FENs we screened reach ~61-64
// (Legal-trap positions: narrow 100, tension 75–92, but volatility ≈ 0 because the tactic is
// found at d=8). We therefore assert the ordering and the quiet bound, and log actual numbers.
import { analysePci } from '../../src/domain/complexityIndex';
import { createNodeEngine } from '../../src/engine/nodeEngine';
import type { UciEngine } from '../../src/shared/types';

const SHARP = 'r2qkbnr/ppp2ppp/2np4/4N3/2B1P3/2N5/PPPP1PPP/R1BbK2R w KQkq - 0 6';   // Legal trap: Bxf7+ Ke7 Nd5#
const QUIET = 'r1bqk1nr/pp1pppbp/2n3p1/2p5/2P5/2N3P1/PP1PPPBP/R1BQK1NR w KQkq - 4 5'; // Symmetrical English

describe('PCI with real Stockfish (d=8 vs d=20, MultiPV 5)', () => {
  let e: UciEngine;
  beforeAll(async () => { e = await createNodeEngine(); }, 30000);
  afterAll(async () => { await e.quit(); });

  it('sharp tactical FEN scores far above a quiet symmetrical opening', async () => {
    const sharp = await analysePci(e, SHARP);
    const quiet = await analysePci(e, QUIET);
    const fmt = (b: typeof sharp) => ({ pci: b.pci, narrow: +b.narrow.toFixed(1), tension: b.tension, king: b.king, vol: +b.vol.toFixed(1) });
    console.log('PCI sharp', fmt(sharp), 'quiet', fmt(quiet));
    expect(quiet.pci).toBeLessThan(25);
    expect(sharp.pci).toBeGreaterThan(quiet.pci + 30);
    expect(sharp.pci).toBeGreaterThanOrEqual(60); // D-21
  }, 120000);
});
