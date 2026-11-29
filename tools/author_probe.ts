// tools/author_probe.ts — authoring aid: shows the engine's view of a position in SAN so content authors
// write only engine-approved moves. Not a verifier (verify_content.ts is the gate).
//
// Usage:
//   node --experimental-strip-types tools/author_probe.ts --moves "e4 c5 Nf3 d6" [--depth 16] [--multipv 4]
//   node --experimental-strip-types tools/author_probe.ts --fen "<fen>" [--then "Nxe5 Qxe5"] [--depth 16]
//   node --experimental-strip-types tools/author_probe.ts --batch file.txt   (one "fen|optional moves" per line)
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { INITIAL_FEN, lineCp, material, pieceCount, playLine, positionFromFen, sideToMove, uciLineToSan } from './lib/chess.ts';
import { cachedAnalyser, EngineCache, engineFingerprint, loadNodeEngine } from './lib/engine.ts';
import { parseArgs } from './verify_content.ts';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const depth = Number(args.depth ?? 16);
  const multiPv = Number(args.multipv ?? 3);
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const cache = new EngineCache(join(root, 'tools/.cache/engine-cache.json'), engineFingerprint());
  const eng = await loadNodeEngine();
  const an = cachedAnalyser(eng, cache);
  const jobs: Array<{ fen: string; then: string[] }> = [];
  if (typeof args.batch === 'string') {
    for (const l of readFileSync(args.batch, 'utf8').split('\n')) {
      const t = l.trim(); if (!t || t.startsWith('#')) continue;
      const [f, m] = t.split('|');
      jobs.push({ fen: f!.trim() === 'start' ? INITIAL_FEN : f!.trim(), then: (m ?? '').trim().split(/\s+/).filter(Boolean) });
    }
  } else if (typeof args.moves === 'string') jobs.push({ fen: INITIAL_FEN, then: args.moves.split(/\s+/).filter(Boolean) });
  else jobs.push({ fen: String(args.fen ?? INITIAL_FEN), then: typeof args.then === 'string' ? args.then.split(/\s+/).filter(Boolean) : [] });
  try {
    for (const j of jobs) {
      const r = playLine(j.fen, j.then);
      if (!r.ok) { console.log(`ILLEGAL: ${JSON.stringify(r.error)}`); continue; }
      const fen = r.finalFen;
      const pos = positionFromFen(fen);
      const m = material(pos);
      console.log(`\nFEN ${fen}\n  ${sideToMove(pos)} to move, ${pieceCount(pos)} pieces, W ${JSON.stringify(m.WHITE)} B ${JSON.stringify(m.BLACK)}${pos.isEnd() ? ' TERMINAL' : ''}`);
      if (pos.isEnd()) continue;
      const a = await an.analyse(fen, { depth, multiPv });
      for (const l of a.lines) {
        const cp = lineCp(l);
        const white = sideToMove(pos) === 'WHITE' ? cp : -cp;
        console.log(`  #${l.multipv} d${l.depth} ${l.mate !== null ? `M${l.mate}` : `${cp}cp`} (W ${white}): ${uciLineToSan(fen, l.moves.slice(0, 10)).join(' ')}`);
      }
    }
  } finally { cache.save(); await eng.quit(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e); process.exit(2); });
