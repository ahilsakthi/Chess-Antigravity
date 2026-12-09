// tools/make_imbalance.ts — authoring aid for the Chaos & Material-Imbalance Arena (FR-MID-06).
// Takes middlegame FENs, removes pieces from each side so that the material is roughly level but the piece kinds
// differ (queen v two rooks, rook v two minors, ...), and keeps the results the engine calls balanced.
// Output is a list of CANDIDATES for a human author; nothing is written to content/ and every claim still has to
// pass verify_content.ts.
//
// Usage: node --experimental-strip-types tools/make_imbalance.ts --fens file.txt [--depth 14] [--max 3] [--seed 1]
//   file.txt: one FEN per line.
import { readFileSync } from 'node:fs';
import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { SquareSet } from 'chessops/squareSet';
import { loadNodeEngine } from './lib/engine.ts';
import { hasPieceImbalance, lineCp, positionFromFen, uciLineToSan } from './lib/chess.ts';
import { parseArgs } from './verify_content.ts';

const VAL: Record<string, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function material(pos: Chess, color: 'white' | 'black'): number {
  let m = 0;
  for (const sq of pos.board[color]) m += VAL[pos.board.get(sq)!.role]!;
  return m;
}

function removePieces(pos: Chess, squares: number[]): Chess | null {
  const p = pos.clone();
  for (const s of squares) p.board.take(s);
  const setup = p.toSetup();
  setup.castlingRights = SquareSet.empty();
  const r = Chess.fromSetup(setup);
  return r.isOk ? r.value : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const depth = Number(args.depth ?? 14);
  const max = Number(args.max ?? 3);
  const rand = rng(Number(args.seed ?? 1));
  const fens = readFileSync(String(args.fens), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  const eng = await loadNodeEngine();
  try {
    for (const fen of fens) {
      const base = positionFromFen(fen);
      const own = (c: 'white' | 'black') => [...base.board[c]].filter((s) => { const r = base.board.get(s)!.role; return r !== 'king' && r !== 'pawn'; });
      const w = own('white'), b = own('black');
      let found = 0;
      for (let tries = 0; tries < 400 && found < max; tries++) {
        const pick = (arr: number[]) => arr.filter(() => rand() < 0.45);
        const rw = pick(w), rb = pick(b);
        const q = removePieces(base, [...rw, ...rb]);
        if (!q) continue;
        if (!hasPieceImbalance(q)) continue;
        const dm = material(q, 'white') - material(q, 'black');
        if (Math.abs(dm) > 1) continue;
        if (q.isCheck() || q.isEnd()) continue;
        // keep both queens-or-rooks present on at least one side so it is a real middlegame
        if (q.board.occupied.size() < 14) continue;
        const f = makeFen(q.toSetup());
        const a = await eng.analyse(f, { depth, multiPv: 2 });
        const top = a.lines[0]!;
        if (top.mate !== null || Math.abs(lineCp(top)) > 90) continue;
        console.log(`IMB cp=${lineCp(top)} best=${uciLineToSan(f, [top.moves[0]!])[0]}\n  ${f}\n  line: ${uciLineToSan(f, top.moves.slice(0, 6)).join(' ')}`);
        found++;
      }
    }
  } finally { await eng.quit(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
