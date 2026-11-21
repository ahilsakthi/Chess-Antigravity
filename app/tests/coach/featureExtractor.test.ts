import {
  extractFeatures, structuralFlags, uciLineToSan, applyUci, detectPhase, isolatedPawns, backwardPawns, mateInOneMoves, positionFromFen,
} from '../../src/domain/featureExtractor';
import { BLUNDERS } from './fixtures';

describe('tactical motif detectors on 10 hand-chosen blunders (engine-free)', () => {
  for (const b of BLUNDERS) {
    it(`${b.name} → ${b.motif}`, () => {
      const r = extractFeatures({ fenBefore: b.fen, playedUci: b.uci, refutationUci: b.refutation });
      expect(r.tacticalMotifs).toContain(b.motif);
      expect(r.highlightedSquares.length).toBeGreaterThan(0);
    });
  }
  it('does not flag a fair trade as a hanging piece', () => {
    // ...Nxe5 dxe5: knight for knight is an even trade.
    const fen = 'r1bqkbnr/pppppppp/2n5/4N3/3P4/8/PPP1PPPP/RNBQKB1R b KQkq - 0 1';
    const r = extractFeatures({ fenBefore: fen, playedUci: 'c6e5', refutationUci: ['d4e5'] });
    expect(r.tacticalMotifs).not.toContain('HANGING_PIECE');
  });
  it('quiet developing move in the opening has no tactical motif', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const r = extractFeatures({ fenBefore: fen, playedUci: 'g1f3', refutationUci: ['b8c6', 'f1b5'] });
    expect(r.tacticalMotifs).toEqual([]);
    expect(r.positionalLaws).toEqual([]);
  });
  it('mate-in-one finder', () => {
    const after = applyUci('4r1k1/p4ppp/8/8/8/8/P4PPP/3R2K1 w - - 0 1', 'd1d7');
    expect(mateInOneMoves(positionFromFen(after)).length).toBe(1);
  });
});

describe('positional law detectors', () => {
  const laws = (fen: string, uci: string) => extractFeatures({ fenBefore: fen, playedUci: uci }).positionalLaws;
  it('ISOLATED_PAWN_CREATED', () => {
    expect(laws('4k3/8/8/8/3p4/2P5/1P6/4K3 w - - 0 1', 'c3d4')).toContain('ISOLATED_PAWN_CREATED');
    expect(isolatedPawns(positionFromFen('4k3/8/8/8/3P4/8/1P6/4K3 w - - 0 1').board, 'white')).toHaveLength(2);
  });
  it('BACKWARD_PAWN_CREATED', () => {
    expect(laws('4k3/8/8/4p3/8/2PP4/8/4K3 w - - 0 1', 'c3c4')).toContain('BACKWARD_PAWN_CREATED');
    expect(backwardPawns(positionFromFen('4k3/8/8/4p3/2P5/3P4/8/4K3 w - - 0 1').board, 'white')).toHaveLength(1);
  });
  it('KING_SHELTER_WEAKENED (only with queens on)', () => {
    expect(laws('3qk3/8/8/8/8/8/5PPP/3Q2K1 w - - 0 1', 'h2h4')).toContain('KING_SHELTER_WEAKENED');
    expect(laws('4k3/8/8/8/8/8/5PPP/3Q2K1 w - - 0 1', 'h2h4')).not.toContain('KING_SHELTER_WEAKENED');
  });
  it('OPEN_FILE_SURRENDERED', () => {
    expect(laws('3rk3/ppp2ppp/8/8/8/8/PPP2PPP/3R2K1 w - - 0 1', 'd1e1')).toContain('OPEN_FILE_SURRENDERED');
  });
  it('BAD_BISHOP', () => {
    expect(laws('4k3/8/8/8/4P3/2PP4/4BP2/6K1 w - - 0 1', 'c3c4')).toContain('BAD_BISHOP');
  });
  it('CASTLING_RIGHTS_LOST and PIECE_UNDEVELOPED (but not when castling)', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    expect(laws(fen, 'e1e2')).toEqual(expect.arrayContaining(['CASTLING_RIGHTS_LOST', 'PIECE_UNDEVELOPED']));
    expect(laws(fen, 'h2h3')).toEqual(['PIECE_UNDEVELOPED']);
    expect(laws('r3k2r/pppqbppp/2np1n2/4p3/2B1P1b1/2NP1N2/PPPQ1PPP/R3K2R w KQkq - 0 8', 'e1g1')).not.toContain('CASTLING_RIGHTS_LOST');
  });
  it('OUTPOST_GIVEN', () => {
    expect(laws('rn2k3/8/8/2p5/8/8/PP2PPPP/4K3 w - - 0 1', 'e2e4')).toContain('OUTPOST_GIVEN');
  });
  it('structuralFlags returns only §3.5 structural flags', () => {
    expect(structuralFlags('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'e1e2')).toEqual(['CASTLING_RIGHTS_LOST']);
  });
});

describe('board utilities', () => {
  it('converts UCI lines (incl. engine castling notation) to SAN and stops at illegal moves', () => {
    const fen = 'r3k2r/pppqbppp/2np1n2/4p3/2B1P1b1/2NP1N2/PPPQ1PPP/R3K2R w KQkq - 0 8';
    expect(uciLineToSan(fen, ['e1g1', 'e8c8', 'a1a8', 'h2h3'])).toEqual(['O-O', 'O-O-O']);
  });
  it('detects phase', () => {
    expect(detectPhase('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBe('OPENING');
    expect(detectPhase('4k3/8/8/8/8/8/5PPP/3R2K1 w - - 0 40')).toBe('ENDGAME');
  });
});
