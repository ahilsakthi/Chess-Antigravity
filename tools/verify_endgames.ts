// tools/verify_endgames.ts — probes the Lichess Syzygy tablebase for every ≤ 7-piece curriculum position and writes
// content/endgames/tablebase_results.json (FR-END-01, M7 task 4). build_content.ts turns MATCH rows into the
// app's tablebase_verified seed so the curriculum works offline.
// Offline (no network or --offline): every position is listed as PENDING and the tool exits 0 unless
// --require-tablebase is given (CI), in which case PENDING or MISMATCH exits 1.
//
// Usage: node --experimental-strip-types tools/verify_endgames.ts [--content content] [--out content/endgames/tablebase_results.json]
//        [--offline] [--require-tablebase] [--delay 500]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { HttpClient } from '../app/src/shared/platform.ts';
import { normalizeFen, playLine } from './lib/chess.ts';
import { loadContent } from './lib/content.ts';
import { createFetchHttpClient, offlineHttpClient } from './lib/http.ts';
import { createTablebaseProber, expectedToWdl, resultPreservingMoves, tablebaseEligible, type TbExpected } from './lib/tablebase.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export interface TbResultRow {
  item_id: string;
  position_id: string;
  fen_normalized: string;
  expected: TbExpected;
  best_move_uci: string | null;
  status: 'MATCH' | 'MISMATCH' | 'PENDING';
  category?: string;
  wdl?: number | null;
  dtz?: number | null;
  best_moves?: string[];
  note?: string;
}
export interface TbResultsFile {
  tool: 'verify_endgames';
  generated_at: string;
  mode: 'online' | 'offline';
  summary: { positions: number; match: number; mismatch: number; pending: number };
  results: TbResultRow[];
}

export async function verifyEndgames(o: { contentDir: string; http: HttpClient; mode: 'online' | 'offline'; delayMs?: number; retry429Ms?: number }): Promise<TbResultsFile> {
  const { items } = loadContent(o.contentDir);
  const tb = createTablebaseProber(o.http, { delayMs: o.delayMs ?? 0, retryAfter429Ms: o.retry429Ms });
  const results: TbResultRow[] = [];
  for (const it of items) {
    for (const p of it.doc.positions ?? []) {
      if (!p.tablebase) continue;
      let fen = p.fen;
      if (p.prelude) { const r = playLine(p.fen, p.prelude); if (!r.ok) continue; fen = r.finalFen; }
      let eligible = false;
      try { eligible = tablebaseEligible(fen); } catch { /* invalid FEN: verify_content reports it */ }
      if (!eligible) continue;
      const best = p.best_move ? playLine(fen, [p.best_move]).steps[0]?.uci ?? null : null;
      const row: TbResultRow = { item_id: it.doc.id, position_id: p.id, fen_normalized: normalizeFen(fen), expected: p.tablebase.expected, best_move_uci: best, status: 'PENDING' };
      const r = await tb.probe(fen);
      if (r.status === 'SKIPPED_OFFLINE') row.note = r.reason;
      else {
        const keep = resultPreservingMoves(r);
        Object.assign(row, { category: r.category, wdl: r.wdl, dtz: r.dtz, best_moves: keep.map((m) => m.uci) });
        const okResult = r.wdl !== null && r.wdl === expectedToWdl(p.tablebase.expected);
        const okMove = best === null || keep.some((m) => m.uci === best);
        row.status = okResult && okMove ? 'MATCH' : 'MISMATCH';
        if (!okResult) row.note = `expected ${p.tablebase.expected}, tablebase ${r.category}`;
        else if (!okMove) row.note = `best_move ${p.best_move} does not keep the result`;
      }
      results.push(row);
    }
  }
  return {
    tool: 'verify_endgames', generated_at: new Date().toISOString(), mode: o.mode,
    summary: {
      positions: results.length, match: results.filter((r) => r.status === 'MATCH').length,
      mismatch: results.filter((r) => r.status === 'MISMATCH').length, pending: results.filter((r) => r.status === 'PENDING').length,
    },
    results,
  };
}

async function main() {
  const { parseArgs } = await import('./verify_content.ts');
  const a = parseArgs(process.argv.slice(2));
  const contentDir = resolve(String(a.content ?? join(REPO_ROOT, 'content')));
  const out = resolve(String(a.out ?? join(contentDir, 'endgames/tablebase_results.json')));
  const offline = a.offline === true;
  const res = await verifyEndgames({
    contentDir, http: offline ? offlineHttpClient : createFetchHttpClient(8000), mode: offline ? 'offline' : 'online', delayMs: Number(a.delay ?? 500),
  });
  if (res.summary.pending === res.summary.positions && res.summary.positions > 0) res.mode = 'offline';
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(res, null, 2) + '\n');
  const s = res.summary;
  console.log(`verify_endgames: ${s.positions} positions — ${s.match} MATCH, ${s.mismatch} MISMATCH, ${s.pending} PENDING (${res.mode}) → ${out}`);
  for (const r of res.results.filter((x) => x.status !== 'MATCH')) console.log(`  ${r.status} ${r.item_id}/${r.position_id}: ${r.note ?? ''}`);
  const strict = a['require-tablebase'] === true;
  process.exit(s.mismatch > 0 || (strict && s.pending > 0) ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e); process.exit(2); });
