import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenings, parseOpeningsTsv, pgnMoves } from '../../../tools/build_openings.ts';

const fx = (f: string) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));

describe('build_openings', () => {
  it('strips move numbers from PGN', () => {
    expect(pgnMoves('1. e4 c5 2. Nf3 d6 *')).toEqual(['e4', 'c5', 'Nf3', 'd6']);
  });

  it('parses the TSV into SAN/UCI/FEN entries', () => {
    const { entries, errors } = parseOpeningsTsv(readFileSync(fx('openings_sample.tsv'), 'utf8'));
    expect(errors).toEqual([]);
    expect(entries).toHaveLength(4);
    const naj = entries.find((e) => e.eco === 'B90')!;
    expect(naj.uci).toEqual(['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6']);
    expect(naj.ply).toBe(10);
    expect(naj.epd).toBe('rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq -');
    const fr = entries.find((e) => e.eco === 'C00')!;
    expect(fr.fen).toBe('rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
  });

  it('writes openings.json sorted by ECO', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'gmf-open-')), 'openings.json');
    const { file, errors } = await buildOpenings([fx('openings_sample.tsv')], out);
    expect(errors).toEqual([]);
    expect(file.openings.map((o) => o.eco)).toEqual(['B20', 'B90', 'C00', 'D35']);
    expect(JSON.parse(readFileSync(out, 'utf8')).count).toBe(4);
  });

  it('rejects illegal lines and writes nothing', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'gmf-open-')), 'openings.json');
    const { errors } = await buildOpenings([fx('openings_bad.tsv')], out);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Broken Line/);
    expect(existsSync(out)).toBe(false);
  });
});
