import { evaluateDrawState, isDeadPosition, legalUcis, playUci, positionFromFen, positionKey } from '../../src/domain/drawRules';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
function game(start: string, moves: string[]): string[] {
  const fens = [start];
  for (const m of moves) fens.push(playUci(fens[fens.length - 1]!, m));
  return fens;
}
const shuffle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];

describe('positionKey', () => {
  it('ignores clocks', () => {
    expect(positionKey(START)).toBe(positionKey(START.replace('0 1', '7 30')));
  });
  it('drops an e.p. square when no e.p. capture is legal', () => {
    expect(positionKey('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'))
      .toBe(positionKey('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'));
  });
  it('keeps the e.p. square when the capture is legal', () => {
    const withEp = 'rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 3';
    expect(positionKey(withEp)).not.toBe(positionKey(withEp.replace(' e3 ', ' - ')));
  });
  it('drops e.p. when the capturing pawn is pinned', () => {
    // black pawn d4 pinned on the 4th rank by Ra4 against Kh4 → exd3 e.p. illegal
    const f = '8/8/8/8/R2pP2k/8/8/4K3 b - e3 0 1';
    expect(positionKey(f)).toBe(positionKey(f.replace(' e3 ', ' - ')));
  });
  it('castling rights distinguish positions; phantom rights are dropped', () => {
    expect(positionKey(START)).not.toBe(positionKey(START.replace('KQkq', 'Qkq')));
    expect(positionKey('4k3/8/8/8/8/8/8/4K2R w KQkq - 0 1')).toBe(positionKey('4k3/8/8/8/8/8/8/4K2R w K - 0 1'));
  });
  it('side to move distinguishes positions', () => {
    expect(positionKey('4k3/8/8/8/8/8/8/R3K3 w - - 0 1')).not.toBe(positionKey('4k3/8/8/8/8/8/8/R3K3 b - - 0 1'));
  });
});

describe('evaluateDrawState (FR-END-05)', () => {
  it('normal position', () => expect(evaluateDrawState([START])).toEqual({ automatic: null, claimable: [] }));

  it('threefold claimable on the 3rd occurrence, not before', () => {
    const two = game(START, [...shuffle]);
    expect(evaluateDrawState(two).claimable).toEqual([]);
    const three = game(START, [...shuffle, ...shuffle]);
    expect(evaluateDrawState(three)).toEqual({ automatic: null, claimable: ['THREEFOLD'] });
  });

  it('fivefold is automatic', () => {
    const four = game(START, [...shuffle, ...shuffle, ...shuffle]);
    expect(evaluateDrawState(four).automatic).toBeNull();
    const five = game(START, [...shuffle, ...shuffle, ...shuffle, ...shuffle]);
    expect(evaluateDrawState(five)).toEqual({ automatic: 'FIVEFOLD', claimable: [] });
  });

  it('lost castling rights break the repetition', () => {
    // King/rook shuffle: after Rh1-g1-h1 the position looks the same but white lost K-side castling
    const s = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';
    const fens = game(s, ['h1g1', 'h8g8', 'g1h1', 'g8h8', 'h1g1', 'h8g8', 'g1h1', 'g8h8']);
    // start key (with KQkq) occurs once; later identical boards have Qq only → 2 occurrences
    expect(evaluateDrawState(fens).claimable).toEqual([]);
    const more = game(fens[fens.length - 1]!, ['h1g1', 'h8g8', 'g1h1', 'g8h8']);
    expect(evaluateDrawState([...fens, ...more.slice(1)]).claimable).toEqual(['THREEFOLD']);
  });

  it('e.p. right makes the first occurrence different', () => {
    // 1.e4 (no legal ep) … keys equal; with a legal ep the first occurrence differs
    const s = 'rnbqkbnr/ppp1pppp/8/8/3p4/8/PPPPPPPP/RNBQKBNR w KQkq - 0 3';
    const fens = game(s, ['e2e4', 'g8f6', 'g1f3', 'f6g8', 'f3g1', 'g8f6', 'g1f3', 'f6g8', 'f3g1']);
    // position after e2e4 (black to move, ep legal) vs after f3g1 (same board, no ep)
    expect(positionKey(fens[1]!)).not.toBe(positionKey(fens[5]!));
    expect(evaluateDrawState(fens).claimable).toEqual([]); // only 2 occurrences without ep
    const fens2 = [...fens, ...game(fens[fens.length - 1]!, ['g8f6', 'g1f3', 'f6g8', 'f3g1']).slice(1)];
    expect(evaluateDrawState(fens2).claimable).toEqual(['THREEFOLD']);
  });

  it('fifty-move claimable at 100 half-moves, 75-move automatic at 150', () => {
    expect(evaluateDrawState(['4k3/8/8/8/8/8/8/R3K3 w - - 99 80']).claimable).toEqual([]);
    expect(evaluateDrawState(['4k3/8/8/8/8/8/8/R3K3 w - - 100 80'])).toEqual({ automatic: null, claimable: ['FIFTY_MOVE'] });
    expect(evaluateDrawState(['4k3/8/8/8/8/8/8/R3K3 w - - 149 80']).automatic).toBeNull();
    expect(evaluateDrawState(['4k3/8/8/8/8/8/8/R3K3 w - - 150 80'])).toEqual({ automatic: 'SEVENTY_FIVE_MOVE', claimable: [] });
  });

  it('checkmate takes precedence over the 75-move rule', () => {
    expect(evaluateDrawState(['R3k3/8/4K3/8/8/8/8/8 b - - 150 100']).automatic).toBe('CHECKMATE');
    expect(evaluateDrawState(game(START, ['f2f3', 'e7e5', 'g2g4', 'd8h4'])).automatic).toBe('CHECKMATE');
  });

  it('stalemate', () => {
    expect(evaluateDrawState(['7k/5Q2/6K1/8/8/8/8/8 b - - 0 1']).automatic).toBe('STALEMATE');
  });

  it.each([
    ['K v K', '4k3/8/8/8/8/8/8/4K3 w - - 0 1', true],
    ['K+B v K', '4k3/8/8/8/8/8/8/2B1K3 w - - 0 1', true],
    ['K+N v K', '4k3/8/8/8/8/8/8/1N2K3 w - - 0 1', true],
    ['K+B v K+B same colour (c1/f8 dark)', '4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1', true],
    ['K+B v K+B opposite colour (c1/c8)', '2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1', false],
    ['K+N v K+N', '1n2k3/8/8/8/8/8/8/1N2K3 w - - 0 1', false],
    ['K+NN v K', '4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1', false],
    ['K+P v K', '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', false],
    ['K+R v K', '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', false],
  ])('insufficient material: %s', (_n, fen, dead) => {
    expect(isDeadPosition(positionFromFen(fen))).toBe(dead);
    expect(evaluateDrawState([fen]).automatic).toBe(dead ? 'INSUFFICIENT_MATERIAL' : null);
  });
});

describe('helpers', () => {
  it('legalUcis uses standard castling notation and expands promotions', () => {
    const ms = legalUcis(positionFromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'));
    expect(ms).toContain('e1g1'); expect(ms).toContain('e1c1'); expect(ms).not.toContain('e1h1');
    const pr = legalUcis(positionFromFen('8/P3k3/8/8/8/8/8/4K3 w - - 0 1'));
    expect(pr.filter((m) => m.startsWith('a7a8'))).toHaveLength(4);
    expect(legalUcis(positionFromFen(START))).toHaveLength(20);
  });
  it('playUci rejects illegal moves', () => {
    expect(() => playUci(START, 'e2e5')).toThrow(/illegal/);
  });
});
