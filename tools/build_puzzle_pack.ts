// tools/build_puzzle_pack.ts — CC0 Lichess puzzle CSV → rating-sliced SQLite pack (FR-TAC-01, M7 task 1).
//
// Input:  lichess_db_puzzle.csv(.zst) — local path or http(s) URL. Columns:
//         PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
//         .zst is decompressed in-process when Node's zlib has zstd support (Node ≥ 22.15); otherwise run
//         `zstd -d lichess_db_puzzle.csv.zst` first and pass the .csv.
// Output: SQLite file with tables puzzles, puzzle_themes, puzzle_openings (+ idx_puzzles_rating) whose DDL is
//         copied verbatim from app/src/data/migrations/001_initial.sql, plus <out>.report.json (size report).
//
// Usage: node --experimental-strip-types tools/build_puzzle_pack.ts --input lichess_db_puzzle.csv.zst
//        [--out content/packs/puzzles_1000_2400.sqlite] [--min-rating 1000] [--max-rating 2400]
//        [--max-count N] [--bucket 100] [--min-plays 0] [--min-popularity -100] [--max-rd 500] [--no-validate]
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import * as zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import initSqlJs from 'sql.js';
import { parseCsvLine } from './lib/csv.ts';
import { playLine } from './lib/chess.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const EXPECTED_HEADER = ['PuzzleId', 'FEN', 'Moves', 'Rating', 'RatingDeviation', 'Popularity', 'NbPlays', 'Themes', 'GameUrl', 'OpeningTags'];

export interface PuzzlePackOptions {
  input: string;
  out: string;
  minRating?: number;
  maxRating?: number;
  /** Cap on puzzles; spread evenly over rating buckets of `bucket` points (first-come within a bucket). */
  maxCount?: number;
  bucket?: number;
  minPlays?: number;
  minPopularity?: number;
  maxRatingDeviation?: number;
  validate?: boolean;
  migrationPath?: string;
  log?: (m: string) => void;
}

export interface PuzzlePackReport {
  tool: 'build_puzzle_pack';
  generated_at: string;
  input: string;
  out: string;
  slice: { min_rating: number; max_rating: number; max_count: number | null; bucket: number; min_plays: number; min_popularity: number; max_rating_deviation: number };
  rows_read: number;
  rows_written: number;
  theme_rows: number;
  opening_rows: number;
  rejected: { out_of_slice: number; quality_filter: number; bucket_full: number; malformed: number; illegal: number; duplicate: number };
  per_bucket: Record<string, number>;
  bytes: number;
  megabytes: number;
  license: 'CC0-1.0';
  source: string;
}

/** Extracts the puzzle-related DDL from the canonical migration so the pack schema is identical. */
export function puzzleDdl(migrationSql: string): string {
  const grab = (re: RegExp, what: string) => { const m = migrationSql.match(re); if (!m) throw new Error(`migration: ${what} not found`); return m[0]; };
  return [
    grab(/CREATE TABLE puzzles \([\s\S]*?\n\);/, 'CREATE TABLE puzzles'),
    grab(/CREATE INDEX idx_puzzles_rating[^;]*;/, 'idx_puzzles_rating'),
    grab(/CREATE TABLE puzzle_themes[^;]*;/, 'CREATE TABLE puzzle_themes'),
    grab(/CREATE TABLE puzzle_openings[^;]*;/, 'CREATE TABLE puzzle_openings'),
  ].join('\n');
}

async function openInput(input: string): Promise<Readable> {
  let stream: Readable;
  if (/^https?:\/\//.test(input)) {
    const res = await fetch(input);
    if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status} ${input}`);
    stream = Readable.fromWeb(res.body as never);
  } else stream = createReadStream(input);
  if (/\.zst(\?|$)/.test(input)) {
    const z = zlib as unknown as { createZstdDecompress?: () => NodeJS.ReadWriteStream };
    if (typeof z.createZstdDecompress !== 'function')
      throw new Error('this Node has no zlib zstd support: run `zstd -d <file>.csv.zst` and pass the .csv');
    stream = stream.pipe(z.createZstdDecompress()) as unknown as Readable;
  }
  return stream;
}

export async function buildPuzzlePack(o: PuzzlePackOptions): Promise<PuzzlePackReport> {
  const log = o.log ?? (() => {});
  const minR = o.minRating ?? 1000, maxR = o.maxRating ?? 2400;
  const bucket = o.bucket ?? 100;
  const minPlays = o.minPlays ?? 0, minPop = o.minPopularity ?? -100, maxRd = o.maxRatingDeviation ?? 500;
  const validate = o.validate ?? true;
  const nBuckets = Math.floor(maxR / bucket) - Math.floor(minR / bucket) + 1;
  const quota = o.maxCount ? Math.ceil(o.maxCount / nBuckets) : Infinity;

  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const migration = readFileSync(o.migrationPath ?? join(REPO_ROOT, 'app/src/data/migrations/001_initial.sql'), 'utf8');
  db.exec(puzzleDdl(migration));
  db.exec('BEGIN');
  const insP = db.prepare('INSERT INTO puzzles (puzzle_id,fen,moves_uci,rating,rating_deviation,popularity,nb_plays,themes,opening_tags,game_url) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const insT = db.prepare('INSERT OR IGNORE INTO puzzle_themes (puzzle_id, theme) VALUES (?,?)');
  const insO = db.prepare('INSERT OR IGNORE INTO puzzle_openings (puzzle_id, opening_tag) VALUES (?,?)');

  const rep: PuzzlePackReport = {
    tool: 'build_puzzle_pack', generated_at: new Date().toISOString(), input: o.input, out: o.out,
    slice: { min_rating: minR, max_rating: maxR, max_count: o.maxCount ?? null, bucket, min_plays: minPlays, min_popularity: minPop, max_rating_deviation: maxRd },
    rows_read: 0, rows_written: 0, theme_rows: 0, opening_rows: 0,
    rejected: { out_of_slice: 0, quality_filter: 0, bucket_full: 0, malformed: 0, illegal: 0, duplicate: 0 },
    per_bucket: {}, bytes: 0, megabytes: 0, license: 'CC0-1.0', source: 'Lichess puzzle database (database.lichess.org), CC0',
  };
  const seen = new Set<string>();
  const rl = createInterface({ input: await openInput(o.input), crlfDelay: Infinity });
  let header: string[] | null = null;
  let col: Record<string, number> = {};
  for await (const line of rl) {
    if (!line.trim()) continue;
    const f = parseCsvLine(line);
    if (!header) {
      if (f[0] === 'PuzzleId') {
        header = f; col = Object.fromEntries(f.map((h, i) => [h, i]));
        const missing = EXPECTED_HEADER.filter((h) => !(h in col));
        if (missing.length) throw new Error(`CSV header missing columns: ${missing.join(', ')}`);
        continue;
      }
      header = EXPECTED_HEADER; col = Object.fromEntries(EXPECTED_HEADER.map((h, i) => [h, i])); // headerless dump
    }
    rep.rows_read++;
    const g = (k: string) => f[col[k]!] ?? '';
    const id = g('PuzzleId'), fen = g('FEN'), moves = g('Moves').trim().split(/\s+/).filter(Boolean);
    const rating = Number(g('Rating')), rd = Number(g('RatingDeviation')), pop = Number(g('Popularity')), plays = Number(g('NbPlays'));
    if (!id || !fen || moves.length < 2 || ![rating, rd, pop, plays].every(Number.isFinite)) { rep.rejected.malformed++; continue; }
    if (rating < minR || rating > maxR) { rep.rejected.out_of_slice++; continue; }
    if (plays < minPlays || pop < minPop || rd > maxRd) { rep.rejected.quality_filter++; continue; }
    if (seen.has(id)) { rep.rejected.duplicate++; continue; }
    const b = String(Math.floor(rating / bucket) * bucket);
    if ((rep.per_bucket[b] ?? 0) >= quota) { rep.rejected.bucket_full++; continue; }
    if (validate && !playLine(fen, moves).ok) { rep.rejected.illegal++; continue; }
    const themes = g('Themes').trim().split(/\s+/).filter(Boolean);
    const openings = g('OpeningTags').trim().split(/\s+/).filter(Boolean);
    insP.run([id, fen, JSON.stringify(moves), Math.round(rating), Math.round(rd), Math.round(pop), Math.round(plays), JSON.stringify(themes), JSON.stringify(openings), g('GameUrl') || null]);
    for (const t of themes) { insT.run([id, t]); rep.theme_rows++; }
    for (const t of openings) { insO.run([id, t]); rep.opening_rows++; }
    seen.add(id);
    rep.per_bucket[b] = (rep.per_bucket[b] ?? 0) + 1;
    rep.rows_written++;
    if (rep.rows_written % 100000 === 0) log(`  ${rep.rows_written} puzzles written (${rep.rows_read} read)`);
  }
  insP.free(); insT.free(); insO.free();
  db.exec('COMMIT');
  db.exec('VACUUM');
  const bytes = db.export();
  db.close();
  mkdirSync(dirname(o.out), { recursive: true });
  writeFileSync(o.out, bytes);
  rep.bytes = statSync(o.out).size;
  rep.megabytes = Math.round((rep.bytes / 1048576) * 100) / 100;
  writeFileSync(`${o.out}.report.json`, JSON.stringify(rep, null, 2) + '\n');
  return rep;
}

async function main() {
  const { parseArgs } = await import('./verify_content.ts');
  const a = parseArgs(process.argv.slice(2));
  if (typeof a.input !== 'string') { console.error('usage: build_puzzle_pack.ts --input <csv|csv.zst|url> [--out file] [--min-rating 1000] [--max-rating 2400] [--max-count N]'); process.exit(2); }
  const minR = Number(a['min-rating'] ?? 1000), maxR = Number(a['max-rating'] ?? 2400);
  const out = resolve(String(a.out ?? join(REPO_ROOT, `content/packs/puzzles_${minR}_${maxR}.sqlite`)));
  const r = await buildPuzzlePack({
    input: a.input, out, minRating: minR, maxRating: maxR,
    maxCount: a['max-count'] !== undefined ? Number(a['max-count']) : undefined,
    bucket: a.bucket !== undefined ? Number(a.bucket) : undefined,
    minPlays: a['min-plays'] !== undefined ? Number(a['min-plays']) : undefined,
    minPopularity: a['min-popularity'] !== undefined ? Number(a['min-popularity']) : undefined,
    maxRatingDeviation: a['max-rd'] !== undefined ? Number(a['max-rd']) : undefined,
    validate: a['no-validate'] !== true,
    log: (m) => console.log(m),
  });
  console.log(`build_puzzle_pack: ${r.rows_written} puzzles (${r.theme_rows} theme rows, ${r.opening_rows} opening rows) from ${r.rows_read} rows → ${out} (${r.megabytes} MB)`);
  console.log(`rejected: ${JSON.stringify(r.rejected)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e); process.exit(1); });
