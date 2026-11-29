// C-3: the reference first-run importer (tools/lib/puzzlePackImport.ts) against the real schema, using the committed
// fixture pack. The app-side importer must satisfy exactly these behaviours.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { importPuzzlePack, sha256Hex, validateManifest } from '../../../tools/lib/puzzlePackImport.ts';
import { freshDb } from '../shared/testDb';

const dir = fileURLToPath(new URL('./fixtures/pack/', import.meta.url));
const manifest = JSON.parse(readFileSync(`${dir}puzzles.manifest.json`, 'utf8'));
const gz = new Uint8Array(readFileSync(`${dir}puzzles.ndjson.gz`));

describe('puzzle pack import (reference implementation)', () => {
  it('imports the pack into puzzles, puzzle_themes and puzzle_openings and records the marker row', async () => {
    const db = await freshDb();
    const r = await importPuzzlePack(db, manifest, gz, { batchRows: 2, nowIso: () => '2026-11-29T00:00:00.000Z' });
    expect(r).toEqual({ status: 'IMPORTED', puzzles: 5, packId: manifest.pack_id });
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM puzzles'))!.c).toBe(5);
    const p = (await db.get<{ moves_uci: string; themes: string; opening_tags: string; rating: number }>("SELECT * FROM puzzles WHERE puzzle_id = '00a02'"))!;
    expect(JSON.parse(p.moves_uci)).toEqual(['d2d4', 'd7d5', 'c2c4']);
    expect(JSON.parse(p.themes)).toEqual(['opening', 'advantage']);
    expect(p.rating).toBe(1490);
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM puzzle_themes'))!.c).toBe(manifest.counts.theme_rows);
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM puzzle_openings'))!.c).toBe(manifest.counts.opening_rows);
    expect((await db.get<{ c: number }>("SELECT COUNT(*) c FROM audit_log WHERE event = 'PUZZLE_PACK_IMPORTED'"))!.c).toBe(1);
  });

  it('is idempotent: a second run is ALREADY_IMPORTED and changes nothing', async () => {
    const db = await freshDb();
    await importPuzzlePack(db, manifest, gz);
    const again = await importPuzzlePack(db, manifest, gz);
    expect(again.status).toBe('ALREADY_IMPORTED');
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM puzzles'))!.c).toBe(5);
    expect((await db.get<{ c: number }>("SELECT COUNT(*) c FROM audit_log WHERE event = 'PUZZLE_PACK_IMPORTED'"))!.c).toBe(1);
  });

  it('refuses a tampered pack (SHA-256 mismatch) and imports nothing', async () => {
    const db = await freshDb();
    const bad = gz.slice(); bad[bad.length - 12] = bad[bad.length - 12]! ^ 0xff;
    await expect(importPuzzlePack(db, manifest, bad)).rejects.toThrow(/SHA-256 mismatch/);
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM puzzles'))!.c).toBe(0);
  });

  it('rolls back everything when the count disagrees with the manifest', async () => {
    const db = await freshDb();
    const lying = { ...manifest, counts: { ...manifest.counts, puzzles: 6 } };
    await expect(importPuzzlePack(db, lying, gz)).rejects.toThrow(/manifest says 6/);
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM puzzles'))!.c).toBe(0);
    expect((await db.get<{ c: number }>('SELECT COUNT(*) c FROM puzzle_themes'))!.c).toBe(0);
  });

  it('validates the manifest and exposes a WebCrypto sha256', async () => {
    expect(() => validateManifest({ ...manifest, format: 'other' })).toThrow(/unsupported format/);
    expect(() => validateManifest({ ...manifest, schema_version_required: 9 })).toThrow(/schema version/);
    expect(await sha256Hex(gz)).toBe(manifest.files[0].sha256);
  });

  it('puzzles are usable by the existing puzzle queries (rating index, theme join)', async () => {
    const db = await freshDb();
    await importPuzzlePack(db, manifest, gz);
    const near = await db.all<{ puzzle_id: string }>('SELECT puzzle_id FROM puzzles ORDER BY ABS(rating - ?) LIMIT 1', [1500]);
    expect(near[0]!.puzzle_id).toBe('00a02');
    const t = await db.all<{ puzzle_id: string }>(`SELECT p.puzzle_id FROM puzzle_themes t JOIN puzzles p ON p.puzzle_id = t.puzzle_id WHERE t.theme = 'english'`);
    expect(t.map((x) => x.puzzle_id)).toEqual(['00a08']);
  });
});
