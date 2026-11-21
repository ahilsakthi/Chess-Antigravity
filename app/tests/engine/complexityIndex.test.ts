import {
  classifyMove, computePci, deltaW, isNearEqual, kingDanger, lineCp, mateToCp, see, tensionCounts, tierForDeltaW, timeFlag, winProb,
} from '../../src/domain/complexityIndex';
import { positionFromFen } from '../../src/domain/drawRules';
import { parseSquare } from 'chessops/util';
import type { AnalysisResult } from '../../src/shared/types';
import { line } from './helpers';

const K = 0.00368208;
const cpForW = (w: number) => (2 / K) * Math.atanh((w - 50) / 50);
const res = (fen: string, lines: ReturnType<typeof line>[]): AnalysisResult => ({ fen, lines, depth: 20, engine: 'STOCKFISH_WASM' });

describe('winProb (§3.1)', () => {
  it('matches the logistic formula and clamps', () => {
    expect(winProb(0)).toBeCloseTo(50, 10);
    expect(winProb(100)).toBeCloseTo(59.1024, 3);
    expect(winProb(1000)).toBeCloseTo(97.5447, 3);
    expect(winProb(5000)).toBe(winProb(1000));
    expect(winProb(-300) + winProb(300)).toBeCloseTo(100, 10);
  });
  it('maps mates to ±1000', () => {
    expect(mateToCp(3)).toBe(1000);
    expect(mateToCp(-2)).toBe(-1000);
    expect(mateToCp(0)).toBe(-1000);
    expect(lineCp({ cp: null, mate: 4 })).toBe(1000);
    expect(lineCp({ cp: 2500, mate: null })).toBe(1000);
  });
  it('deltaW is never negative', () => {
    expect(deltaW(0, 200)).toBe(0);
    expect(deltaW(200, 0)).toBeCloseTo(winProb(200) - 50, 10);
  });
});

describe('mistake tiers', () => {
  it.each([
    [2.99, 'BEST'], [3.0, 'GOOD'], [6.9, 'GOOD'], [6.999, 'GOOD'], [7.0, 'INACCURACY'], [11.99, 'INACCURACY'],
    [12.0, 'MISTAKE'], [21.99, 'MISTAKE'], [22.0, 'BLUNDER'], [60, 'BLUNDER'],
  ])('ΔW %f → %s', (dw, tier) => expect(tierForDeltaW(dw)).toBe(tier));

  it('classifyMove uses ΔW alone at the 7/12/22 boundaries', () => {
    const at = (dw: number) => classifyMove({ cpBestBefore: 0, cpPlayedAfter: cpForW(50 - dw) });
    expect(at(6.9).tier).toBe('GOOD');
    expect(at(6.9).deltaW).toBeCloseTo(6.9, 6);
    expect(at(7.001).tier).toBe('INACCURACY');
    expect(at(11.999).tier).toBe('INACCURACY');
    expect(at(12.001).tier).toBe('MISTAKE');
    expect(at(21.999).tier).toBe('MISTAKE');
    expect(at(22.001).tier).toBe('BLUNDER');
  });
  it('blunder overrides for lost mate / TB win→loss', () => {
    expect(classifyMove({ cpBestBefore: 1000, cpPlayedAfter: 990, mateLost: true }).tier).toBe('BLUNDER');
    expect(classifyMove({ cpBestBefore: 500, cpPlayedAfter: 500, tablebaseWinToLoss: true }).tier).toBe('BLUNDER');
    expect(classifyMove({ cpBestBefore: 500, cpPlayedAfter: 500 }).tier).toBe('BEST');
  });
  it('near-equal rule (<3% W)', () => {
    expect(isNearEqual(30, 20)).toBe(true);
    expect(isNearEqual(100, 0)).toBe(false);
    expect(isNearEqual(0, cpForW(47.01))).toBe(true);
    expect(isNearEqual(0, cpForW(46.99))).toBe(false);
  });
});

describe('time flags (§3.2, FR-TOUR-01)', () => {
  it('classical / rapid / other', () => {
    expect(timeFlag(75, 44_999, 'CLASSICAL')).toBe('IMPULSIVE_BLITZ');
    expect(timeFlag(75, 45_000, 'CLASSICAL')).toBe('NORMAL');
    expect(timeFlag(74, 1_000, 'CLASSICAL')).toBe('NORMAL');
    expect(timeFlag(80, 14_000, 'RAPID')).toBe('IMPULSIVE_BLITZ');
    expect(timeFlag(80, 16_000, 'RAPID')).toBe('NORMAL');
    expect(timeFlag(25, 420_001, 'CLASSICAL')).toBe('TIME_SINKHOLE');
    expect(timeFlag(26, 900_000, 'CLASSICAL')).toBe('NORMAL');
    expect(timeFlag(10, 120_001, 'RAPID')).toBe('TIME_SINKHOLE');
    expect(timeFlag(10, 120_000, 'RAPID')).toBe('NORMAL');
    expect(timeFlag(90, 1, 'OTHER')).toBe('NORMAL');
  });
});

describe('PCI components', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  it('SEE', () => {
    // exd5 wins a knight defended by a pawn: +3 -1 = +2
    const p = positionFromFen('4k3/8/2p5/3n4/4P3/8/8/4K3 w - - 0 1');
    expect(see(p, parseSquare('e4')!, parseSquare('d5')!)).toBe(2);
    // Qxd5 takes a pawn defended by a pawn: -8
    const q = positionFromFen('4k3/8/2p5/3p4/8/8/8/3QK3 w - - 0 1');
    expect(see(q, parseSquare('d1')!, parseSquare('d5')!)).toBe(-8);
    // x-ray: Rxd5 with Q behind vs single defender rook: R takes P(1), R recaptures, Q recaptures → +1
    const x = positionFromFen('3rk3/8/8/3p4/8/8/3R4/3QK3 w - - 0 1');
    expect(see(x, parseSquare('d2')!, parseSquare('d5')!)).toBe(1);
  });
  it('tension counts: start position is quiet; pins and hanging pieces counted', () => {
    expect(tensionCounts(positionFromFen(START))).toEqual({ checks: 0, captures: 0, hangingOrPinned: 0 });
    // Knight c6 pinned by Bb5 to Ke8 (the bishop itself is not attacked).
    const pin = tensionCounts(positionFromFen('4k3/8/2n5/1B6/8/8/8/4K3 w - - 0 1'));
    expect(pin.hangingOrPinned).toBe(1);
    // Undefended knight attacked by a bishop counts as hanging (not pinned here).
    expect(tensionCounts(positionFromFen('4k3/8/2n5/8/4B3/8/8/4K3 w - - 0 1')).hangingOrPinned).toBe(1);
    // Defended knight attacked by a pawn (lower value) also counts.
    expect(tensionCounts(positionFromFen('4k3/1p6/2n5/3P4/8/8/8/4K3 b - - 0 1')).hangingOrPinned).toBe(1);
    expect(pin.checks).toBe(1);   // Bxc6+
    expect(pin.captures).toBe(1);
  });
  it('king danger is symmetric at the start and rises with an exposed king', () => {
    const s = positionFromFen(START);
    expect(kingDanger(s, 'white')).toBe(kingDanger(s, 'black'));
    const exposed = positionFromFen('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    expect(kingDanger(exposed, 'white')).toBeGreaterThan(kingDanger(exposed, 'black'));
  });
  it('composite uses spec formulas and weights', () => {
    const fen = START;
    const deep = res(fen, [line('e2e4', 0, 1), line('d2d4', cpForW(40), 2)]);
    const shallow = res(fen, [line('e2e4', 100, 1)]);
    const b = computePci(fen, { shallow, deep });
    expect(b.narrow).toBeCloseTo(28, 6);
    expect(b.vol).toBeCloseTo(35, 6);
    expect(b.tension).toBe(0);
    expect(b.king).toBe(0);
    expect(b.pci).toBe(Math.round(0.35 * 28 + 0.2 * 35));
  });
  it('requires MultiPV ≥ 2 when there is a choice', () => {
    expect(() => computePci(START, { shallow: res(START, [line('e2e4', 0, 1)]), deep: res(START, [line('e2e4', 0, 1)]) })).toThrow(/MultiPV/);
  });
});
