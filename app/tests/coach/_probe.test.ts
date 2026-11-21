import { createNodeEngine } from '../../src/engine/nodeEngine';
import { extractFeatures, applyUci, uciLineToSan } from '../../src/domain/featureExtractor';
const C: Array<[string, string, string]> = [
  ['hangQ', 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3', 'd1g4'],
  ['hangB', 'rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'f1b5'],
  ['forkQ', 'rnbqkbnr/pp2pppp/2pp4/8/3P1B2/4P3/PPP1NPPP/RN1QKB1R w KQkq - 0 1', 'f4g5'],
  ['forkN2', 'r2qk2r/pp3ppp/8/8/3n4/N5Q1/PP3PPP/R3K2R w KQkq - 0 1', 'a3c4'],
  ['pin', '2b1r1k1/ppp2ppp/8/8/4N3/8/PPP3PP/3R1K2 w - - 0 1', 'f1e1'],
  ['skewer', 'r1b2rk1/pp2qppp/8/8/8/8/PP1BKPPP/RQ5R w - - 0 1', 'e2d3'],
  ['disc', 'rnbqr1k1/pppp1ppp/8/8/4n3/8/PPPP1PPP/RNBQKB1R w KQ - 0 1', 'd1g4'],
  ['backrank', '4r1k1/p4ppp/8/8/8/8/P4PPP/3R2K1 w - - 0 1', 'd1d7'],
  ['scholar', 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3', 'g8f6'],
  ['overload', 'r4rk1/pppq1ppp/4p3/3n1b2/2B5/5Q2/PPP2PPP/RN3RK1 b - - 0 1', 'e6e5'],
];
it('probe', async () => {
  const eng = await createNodeEngine();
  try {
    for (const [name, fen, uci] of C) {
      const after = applyUci(fen, uci);
      const a = await eng.analyse(after, { depth: 12, multiPv: 1 });
      const pv = a.lines[0]!;
      const f = extractFeatures({ fenBefore: fen, playedUci: uci, refutationUci: pv.moves, refutationMate: pv.mate });
      console.log(name, pv.cp, pv.mate, uciLineToSan(after, pv.moves, 6).join(' '), '|', f.tacticalMotifs.join(','), '|', f.positionalLaws.join(','), f.highlightedSquares.join(' '));
    }
  } finally { await eng.quit(); }
}, 120000);
