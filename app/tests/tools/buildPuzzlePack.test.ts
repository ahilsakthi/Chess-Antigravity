import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';
import initSqlJs from 'sql.js';
import { buildPuzzlePack, puzzleDdl } from '../../../tools/build_puzzle_pack.ts';
import { parseCsvLine } from '../../../tools/lib/csv.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/puzzles_sample.csv', import.meta.url));
const MIGRATION = fileURLToPath(new URL('../../src/data/migrations/001_initial.sql', import.meta.url));

async function openPack(path: string) {
  const SQL = await initSqlJs();
  return new SQL.Database(readFileSync(path));
}
const q = (db: { exec: (s: string) => Array<{ values: unknown[][] }> }, sql: string) => db.exec(sql)[0]?.values ?? [];

describe('build_puzzle_pack', () => {
  it('parses quoted CSV fields', () => {
    expect(parseCsvLine('a,"b,c","d ""e"""')).toEqual(['a', 'b,c', 'd "e"']);
  });

  it('builds the default 1000–2400 slice with correct rows, themes and openings', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'gmf-pack-')), 'pack.sqlite');
    const rep = await buildPuzzlePack({ input: FIXTURE, out });
    expect(rep.rows_read).toBe(10);
    expect(rep.rows_written).toBe(5);
    expect(rep.rejected).toEqual({ out_of_slice: 2, quality_filter: 0, bucket_full: 0, malformed: 1, illegal: 1, duplicate: 1 });
    expect(rep.theme_rows).toBe(9);
    expect(rep.opening_rows).toBe(5);
    expect(rep.bytes).toBeGreaterThan(0);
    const db = await openPack(out);
    expect(q(db, 'SELECT puzzle_id FROM puzzles ORDER BY puzzle_id').map((r) => r[0])).toEqual(['00a01', '00a02', '00a03', '00a08', '00a09']);
    expect(q(db, 'SELECT MIN(rating), MAX(rating) FROM puzzles')[0]).toEqual([1000, 2400]);
    expect(JSON.parse(q(db, "SELECT moves_uci FROM puzzles WHERE puzzle_id='00a02'")[0]![0] as string)).toEqual(['d2d4', 'd7d5', 'c2c4']);
    expect(q(db, "SELECT opening_tag FROM puzzle_openings WHERE puzzle_id='00a02' ORDER BY opening_tag").map((r) => r[0])).toEqual(['Queens_Gambit', 'Queens_Gambit_Accepted']);
    expect(q(db, "SELECT COUNT(*) FROM puzzle_themes WHERE theme='opening'")[0]![0]).toBe(4);
    expect(JSON.parse(readFileSync(`${out}.report.json`, 'utf8')).rows_written).toBe(5);
    db.close();
  });

  it('uses DDL identical to 001_initial.sql', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'gmf-pack-')), 'pack.sqlite');
    await buildPuzzlePack({ input: FIXTURE, out });
    const db = await openPack(out);
    const norm = (s: string) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').replace(/;$/, '').trim();
    const ddl = puzzleDdl(readFileSync(MIGRATION, 'utf8')).split(/;\n?/).map(norm).filter(Boolean);
    const inPack = q(db, "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").map((r) => norm(r[0] as string));
    for (const stmt of ddl) expect(inPack).toContain(stmt);
    expect(inPack).toHaveLength(ddl.length);
    db.close();
  });

  it('honours custom rating slice, quality filters and max-count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gmf-pack-'));
    const a = await buildPuzzlePack({ input: FIXTURE, out: join(dir, 'a.sqlite'), minRating: 1400, maxRating: 2500 });
    expect(a.rows_written).toBe(4); // 1490, 2399, 2400, 2401
    const b = await buildPuzzlePack({ input: FIXTURE, out: join(dir, 'b.sqlite'), minPlays: 100, minPopularity: 0 });
    expect(b.rows_written).toBe(4);
    expect(b.rejected.quality_filter).toBe(1);
    const c = await buildPuzzlePack({ input: FIXTURE, out: join(dir, 'c.sqlite'), maxCount: 1, bucket: 2000, minRating: 1000, maxRating: 2400 });
    // buckets 0 (ratings < 2000) and 2000 (≥ 2000); quota = ceil(1/2) = 1 per bucket
    expect(c.rows_written).toBe(2);
    expect(c.rejected.bucket_full).toBeGreaterThan(0);
  });

  it('reads .zst input when Node zlib supports zstd', async () => {
    const z = zlib as unknown as { zstdCompressSync?: (b: Buffer) => Buffer };
    if (typeof z.zstdCompressSync !== 'function') return; // documented fallback: zstd -d in CI
    const dir = mkdtempSync(join(tmpdir(), 'gmf-pack-'));
    const zst = join(dir, 'p.csv.zst');
    writeFileSync(zst, z.zstdCompressSync(readFileSync(FIXTURE)));
    const rep = await buildPuzzlePack({ input: zst, out: join(dir, 'z.sqlite') });
    expect(rep.rows_written).toBe(5);
  });
});
