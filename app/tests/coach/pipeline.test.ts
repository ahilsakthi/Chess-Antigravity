import { createNodeEngine } from '../../src/engine/nodeEngine';
import { CoachService } from '../../src/services/coachService';
import { sanWhitelist, squareAllowlist, verifySan } from '../../src/domain/coachTemplates';
import { uciLineToSan, applyUci } from '../../src/domain/featureExtractor';
import type { AnalysisProvider } from '../../src/shared/ports';
import type { AnalysisResult, PvLine, UciEngine } from '../../src/shared/types';
import { freshDb } from '../shared/testDb';
import { BLUNDERS, insertGame, seqIds } from './fixtures';

// Depth: BRD FR-COACH-06 asks for d >= 20; that takes ~65 s on this sandbox, so the default is 16 (~20 s) and CI / release
// runs can set GF_COACH_TEST_DEPTH=20 for the BRD-strength check.
const DEPTH = Number(process.env.GF_COACH_TEST_DEPTH) || 16;

describe(`full pipeline with the real Node Stockfish engine (depth ${DEPTH})`, () => {
  let eng: UciEngine;
  beforeAll(async () => { eng = await createNodeEngine(); }, 60000);
  afterAll(async () => { await eng.quit(); });

  for (const b of BLUNDERS) {
    it(`${b.name}: motif ${b.motif}, whitelisted output`, async () => {
      await eng.newGame();
      const coach = new CoachService({ analysis: eng, depth: DEPTH });
      const moverColor = b.fen.split(' ')[1] === 'w' ? 'WHITE' : 'BLACK';
      const { factSheet: fs, rendered } = await coach.autopsy({ fenBefore: b.fen, playedUci: b.uci, moverColor });
      expect(['MISTAKE', 'BLUNDER']).toContain(fs.error_tier);
      expect(fs.tactical_motifs_allowed).toContain(b.motif);
      expect(fs.is_near_equal).toBe(false);
      // every SAN in the fact sheet is legal from its stated position
      expect(uciLineToSan(b.fen, [b.uci])).toEqual([fs.played_move_san]);
      expect(fs.refutation_line_san.length).toBeGreaterThan(0);
      expect(fs.board_arrows[0]!.brush).toBe('red');
      expect(fs.board_arrows.some((a) => a.brush === 'green')).toBe(true);
      const texts = [rendered.layer1_tactical_refutation, rendered.layer2_positional_cause, rendered.layer3_missed_prophylaxis, rendered.layer4_superior_plan];
      for (const t of texts) expect(verifySan(t, sanWhitelist(fs), squareAllowlist(fs)).violations).toEqual([]);
      expect(rendered.generation_source).toBe('DETERMINISTIC_TEMPLATE');
      expect(rendered.template_ids).toHaveLength(4);
      expect(texts.join(' ')).toContain(fs.played_move_san);
    }, 60000);
  }

  it('saveAutopsy stores the result in coaching_autopsies', async () => {
    const db = await freshDb();
    const b = BLUNDERS[0]!;
    await insertGame(db, 'g1', [{ id: 'm1', ply: 5, side: 'WHITE', fen: b.fen, uci: b.uci, san: 'Qg4' }]);
    const coach = new CoachService({ analysis: eng, depth: DEPTH, db, ids: seqIds('a') });
    const out = await coach.autopsy({ fenBefore: b.fen, playedUci: b.uci, moverColor: 'WHITE' });
    const id = await coach.saveAutopsy('m1', out);
    const row = await db.get<{ generation_source: string; template_ids: string; tactical_motifs: string }>('SELECT * FROM coaching_autopsies WHERE id = ?', [id]);
    expect(row!.generation_source).toBe('DETERMINISTIC_TEMPLATE');
    expect(JSON.parse(row!.tactical_motifs)).toContain('HANGING_PIECE');
    expect(JSON.parse(row!.template_ids)).toHaveLength(4);
  }, 60000);
});

describe('near-equal rule and tiering (scripted analysis)', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const line = (moves: string[], cp: number, multipv = 1, mate: number | null = null): PvLine => ({ moves, cp: mate === null ? cp : null, mate, depth: 20, multipv });
  const res = (fen: string, lines: PvLine[]): AnalysisResult => ({ fen, lines, depth: 20, engine: 'STOCKFISH_WASM' });
  const scripted = (before: PvLine[], after: PvLine[]): AnalysisProvider => ({
    async analyse(fen) {
      if (fen === START) return res(fen, before);
      if (fen.split(' ')[1] === 'b' && fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP')) return res(fen, [line(['e7e5'], 10)]); // null-move probe
      return res(fen, after);
    },
  });
  const before = [line(['e2e4', 'e7e5', 'g1f3'], 30, 1), line(['d2d4', 'd7d5', 'c2c4'], 25, 2), line(['g1f3', 'd7d5'], 20, 3), line(['g2g4', 'd7d5'], -120, 4)];

  it('second-best move within 3% renders the judgment-call variant', async () => {
    const coach = new CoachService({ analysis: scripted(before, [line(['d7d5'], -25)]) });
    const { factSheet, rendered } = await coach.autopsy({ fenBefore: START, playedUci: 'd2d4', moverColor: 'WHITE' });
    expect(factSheet.is_near_equal).toBe(true);
    expect(factSheet.error_tier).toBe('BEST');
    expect(factSheet.alternative_moves_san).toEqual(['d4', 'Nf3']);
    expect(factSheet.opponent_threat_before_move).toBeNull();
    expect(rendered.template_ids).toEqual(['judg.l1', 'judg.l2', 'judg.l3', 'judg.l4']);
    expect(rendered.layer1_tactical_refutation).toContain('e4');
    expect(rendered.layer1_tactical_refutation).toContain('not a mistake');
  });

  it('a clearly worse move is graded by ΔW and not near-equal', async () => {
    const coach = new CoachService({ analysis: scripted(before, [line(['d7d5', 'g4g5'], 120)]) });
    const { factSheet } = await coach.autopsy({ fenBefore: START, playedUci: 'g2g4', moverColor: 'WHITE' });
    expect(factSheet.is_near_equal).toBe(false);
    expect(factSheet.error_tier).toBe('MISTAKE'); // W(30)-W(-120) ≈ 13.6
    expect(factSheet.win_prob_drop).toBeCloseTo(13.6, 1);
    expect(factSheet.refutation_line_san).toEqual(['d5', 'g5']);
    expect(factSheet.positional_laws_broken).toContain('PIECE_UNDEVELOPED');
  });

  it('reports the opponent threat from the null-move probe when significant', async () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const eng = await createNodeEngine();
    try {
      const coach = new CoachService({ analysis: eng, depth: 10 });
      const { factSheet } = await coach.autopsy({ fenBefore: fen, playedUci: 'g8f6', moverColor: 'BLACK' });
      expect(factSheet.opponent_threat_before_move).toEqual({ uci: 'h5f7', san: 'Qxf7#', target_square: 'f7' });
      expect(factSheet.board_arrows.find((a) => a.brush === 'yellow')).toEqual({ orig: 'h5', dest: 'f7', brush: 'yellow' });
      expect(factSheet.refutation_line_san).toEqual(['Qxf7#']);
      expect(factSheet.error_tier).toBe('BLUNDER');
      expect(applyUci(fen, 'g8f6')).toBeTruthy();
    } finally { await eng.quit(); }
  }, 60000);

  it('rejects a move that is illegal or a mover colour that does not match', async () => {
    const coach = new CoachService({ analysis: scripted(before, []) });
    await expect(coach.autopsy({ fenBefore: START, playedUci: 'e2e5', moverColor: 'WHITE' })).rejects.toThrow(/illegal/);
    await expect(coach.autopsy({ fenBefore: START, playedUci: 'e2e4', moverColor: 'BLACK' })).rejects.toThrow(/moverColor/);
  });
});
