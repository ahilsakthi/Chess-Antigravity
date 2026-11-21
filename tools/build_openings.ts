// tools/build_openings.ts — lichess-org/chess-openings TSV (a.tsv … e.tsv; columns eco, name, pgn) →
// app/src/generated/openings.json with SAN, UCI and FEN/EPD per line (M5). Every line is replayed with chessops;
// any illegal line fails the build.
//
// Usage: node --experimental-strip-types tools/build_openings.ts --input <dir|file.tsv|url>[,<more>] [--out app/src/generated/openings.json]
//   CI: clone https://github.com/lichess-org/chess-openings (CC0) and pass the checkout directory.
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { INITIAL_FEN, playLine } from './lib/chess.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export interface OpeningEntry {
  eco: string;
  name: string;
  pgn: string;
  san: string[];
  uci: string[];
  fen: string;
  epd: string;
  ply: number;
}
export interface OpeningsFile {
  generated_at: string;
  source: string;
  license: 'CC0-1.0';
  count: number;
  openings: OpeningEntry[];
}

/** Turns "1. e4 e5 2. Nf3" into ["e4","e5","Nf3"]. */
export function pgnMoves(pgn: string): string[] {
  return pgn.replace(/\{[^}]*\}/g, ' ').replace(/\d+\.(\.\.)?/g, ' ').split(/\s+/)
    .filter((t) => t && !['1-0', '0-1', '1/2-1/2', '*'].includes(t));
}

export function parseOpeningsTsv(text: string, label = 'tsv'): { entries: OpeningEntry[]; errors: string[] } {
  const entries: OpeningEntry[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/);
  const header = (lines[0] ?? '').split('\t').map((h) => h.trim().toLowerCase());
  const iE = header.indexOf('eco'), iN = header.indexOf('name'), iP = header.indexOf('pgn');
  if (iE < 0 || iN < 0 || iP < 0) return { entries, errors: [`${label}: header must contain eco, name, pgn (got ${header.join(',')})`] };
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (!raw.trim()) continue;
    const f = raw.split('\t');
    const eco = (f[iE] ?? '').trim(), name = (f[iN] ?? '').trim(), pgn = (f[iP] ?? '').trim();
    if (!/^[A-E]\d\d$/.test(eco) || !name || !pgn) { errors.push(`${label}:${i + 1}: malformed row`); continue; }
    const r = playLine(INITIAL_FEN, pgnMoves(pgn));
    if (!r.ok) { errors.push(`${label}:${i + 1}: ${eco} ${name}: ${r.error!.reason}`); continue; }
    const fen = r.finalFen;
    entries.push({ eco, name, pgn, san: r.steps.map((s) => s.san), uci: r.steps.map((s) => s.uci), fen, epd: fen.split(' ').slice(0, 4).join(' '), ply: r.steps.length });
  }
  return { entries, errors };
}

async function readSource(src: string): Promise<Array<{ label: string; text: string }>> {
  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${src}`);
    return [{ label: src, text: await res.text() }];
  }
  if (statSync(src).isDirectory()) {
    return readdirSync(src).filter((f) => /^[a-e]\.tsv$/.test(f)).sort().map((f) => ({ label: f, text: readFileSync(join(src, f), 'utf8') }));
  }
  return [{ label: src, text: readFileSync(src, 'utf8') }];
}

export async function buildOpenings(inputs: string[], out: string): Promise<{ file: OpeningsFile; errors: string[] }> {
  const all: OpeningEntry[] = [];
  const errors: string[] = [];
  for (const src of inputs) for (const { label, text } of await readSource(src)) {
    const r = parseOpeningsTsv(text, label);
    all.push(...r.entries); errors.push(...r.errors);
  }
  if (!all.length && !errors.length) errors.push('no openings found in input');
  const dedup = new Map<string, OpeningEntry>();
  for (const e of all) dedup.set(`${e.eco}|${e.name}|${e.uci.join(' ')}`, e);
  const openings = [...dedup.values()].sort((a, b) => a.eco.localeCompare(b.eco) || a.name.localeCompare(b.name) || a.ply - b.ply);
  const file: OpeningsFile = {
    generated_at: new Date().toISOString(), source: 'lichess-org/chess-openings', license: 'CC0-1.0', count: openings.length, openings,
  };
  if (!errors.length) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(file) + '\n'); }
  return { file, errors };
}

async function main() {
  const { parseArgs } = await import('./verify_content.ts');
  const a = parseArgs(process.argv.slice(2));
  if (typeof a.input !== 'string') { console.error('usage: build_openings.ts --input <dir|file.tsv|url>[,...] [--out app/src/generated/openings.json]'); process.exit(2); }
  const out = resolve(String(a.out ?? join(REPO_ROOT, 'app/src/generated/openings.json')));
  const { file, errors } = await buildOpenings(a.input.split(','), out);
  if (errors.length) { console.error(`build_openings: ${errors.length} error(s); nothing written:\n  ${errors.slice(0, 50).join('\n  ')}`); process.exit(1); }
  console.log(`build_openings: ${file.count} openings → ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e); process.exit(1); });
