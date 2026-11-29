// H-9: tools/build_banded_starts.ts and the committed content/modes/_banded_starts.json it produced.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import { applyRemoval, BANDS, checkBandedFile, loadSources, mirrorFen, type BandedFile } from '../../../tools/build_banded_starts';
import { cachedAnalyser, loadNodeEngine } from '../../../tools/lib/engine';
import { positionFromFen } from '../../../tools/lib/chess';

const file = JSON.parse(readFileSync(fileURLToPath(new URL('../../../content/modes/_banded_starts.json', import.meta.url)), 'utf8')) as BandedFile;
const sq = (s: string) => parseSquare(s)!;
const norm = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

describe('mirrorFen / applyRemoval', () => {
  const fen = 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R1BQKB1R w KQ - 0 8';
  it('mirrors colours and board; twice is the identity', () => {
    const m = mirrorFen(fen);
    expect(m.split(' ')[1]).toBe('b');
    expect(m.split(' ')[0]!.split('/')[0]).toBe('r1bqkb1r'); // White's back rank became Black's, upside-down
    expect(norm(mirrorFen(m))).toBe(norm(fen));
  });
  it('mirror keeps legality and castling rights swap colour', () => {
    const m = mirrorFen(fen);
    expect(m.split(' ')[2]).toBe('kq');
    expect(() => positionFromFen(m)).not.toThrow();
  });
  it('removing a rook drops its castling right; illegal / checking results are refused', () => {
    const out = applyRemoval('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1', [sq('h1')])!;
    expect(out.split(' ')[2]).toBe('Qkq');
    expect(applyRemoval(fen, [sq('e4')])).toBeNull(); // empty square
    expect(applyRemoval('4k3/8/8/4r3/8/8/8/4KB2 w - - 0 1', [sq('f1')])).toBeNull(); // the player would start in check
    expect(applyRemoval('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', [sq('a1')])).toBeNull(); // bare kings: terminal
    expect(applyRemoval('4k3/8/8/8/8/8/8/4K3 w - - 0 1', [sq('e1')])).toBeNull(); // no king left
  });
});

describe('committed banded starts (content/modes/_banded_starts.json)', () => {
  it('bands match the BRD ranges and the file declares them', () => {
    expect(BANDS.SWINDLE).toMatchObject({ minCp: -550, maxCp: -300 });
    expect(BANDS.CONVERSION).toMatchObject({ minCp: 130, maxCp: 220 });
    expect(file.bands).toEqual(JSON.parse(JSON.stringify(BANDS)));
    expect(file.verify_depth).toBeGreaterThanOrEqual(16);
  });

  it('every mode has at least 16 positions, each stored and verified for both colours with the player to move', () => {
    for (const mode of ['SWINDLE', 'CONVERSION', 'TORTURE'] as const) {
      const es = file.entries.filter((e) => e.mode === mode);
      expect(es.length).toBeGreaterThanOrEqual(16);
      expect(new Set(es.map((e) => e.placements.WHITE.fen)).size).toBe(es.length);
      for (const e of es) {
        const { minCp, maxCp } = BANDS[mode];
        for (const colour of ['WHITE', 'BLACK'] as const) {
          const p = e.placements[colour];
          const pos = Chess.fromSetup(parseFen(p.fen).unwrap()).unwrap();
          expect(pos.turn).toBe(colour === 'WHITE' ? 'white' : 'black');
          expect(pos.isEnd()).toBe(false);
          expect(pos.isCheck()).toBe(false);
          expect(p.evalCp).toBeGreaterThanOrEqual(minCp);
          expect(p.evalCp).toBeLessThanOrEqual(maxCp);
          expect(p.evalCpMid).toBeGreaterThanOrEqual(minCp);
          expect(p.evalCpMid).toBeLessThanOrEqual(maxCp);
        }
        expect(norm(mirrorFen(e.placements.WHITE.fen))).toBe(norm(e.placements.BLACK.fen));
      }
    }
  });

  it('sources are real shipped content positions', () => {
    const ids = new Set(loadSources(fileURLToPath(new URL('../../../content', import.meta.url))).map((s) => s.id));
    for (const e of file.entries) expect(ids.has(e.source)).toBe(true);
  });

  it('Stockfish still agrees (sample of every mode, both colours, depth 14)', async () => {
    const eng = await loadNodeEngine();
    try {
      const an = cachedAnalyser(eng, null);
      const sample = new Set(['SWINDLE', 'CONVERSION', 'TORTURE'].flatMap((m) => file.entries.filter((e) => e.mode === m).slice(0, 2).map((e) => e.id)));
      const problems = await checkBandedFile(an, file, 14, (e) => sample.has(e.id));
      expect(problems).toEqual([]);
    } finally { await eng.quit(); }
  }, 120000);
});
