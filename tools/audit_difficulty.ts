// tools/audit_difficulty.ts — content-audit aid: flags middlegame/opening positions that are too easy for a
// 1600-2000 tournament player. A position is "trivial" when its answer is a mate in one, a free capture of a
// hanging piece, or the move a 2-ply search already prefers while every alternative loses material.
// Not part of the shipped content gate; run by hand after adding or replacing exercises.
//
// Usage: node --experimental-strip-types tools/audit_difficulty.ts [--depth 14] [--dir content/middlegame]
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUci } from 'chessops/util';
import { attacks } from 'chessops/attacks';
import { loadNodeEngine } from './lib/engine.ts';
import { positionFromFen, playLine } from './lib/chess.ts';
import { parseArgs } from './verify_content.ts';

const VAL: Record<string, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };

/** True when the first move captures a piece that is undefended, or worth more than the capturer. */
function freeCapture(fen: string, san: string): boolean {
  const pos = positionFromFen(fen);
  const r = playLine(fen, [san]);
  if (!r.ok) return false;
  const uci = r.steps[0]!.uci;
  const mv = parseUci(uci);
  if (!mv || !('from' in mv)) return false;
  const victim = pos.board.get(mv.to);
  const mover = pos.board.get(mv.from);
  if (!victim || !mover) return false;
  const after = positionFromFen(r.finalFen);
  // Is the destination square attacked by the new side to move (the victim's side)?
  let attacked = false;
  for (const sq of after.board[after.turn]) {
    const p = after.board.get(sq)!;
    if (attacks(p, sq, after.board.occupied).has(mv.to)) { attacked = true; break; }
  }
  return !attacked || VAL[victim.role]! > VAL[mover.role]!;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const depth = Number(args.depth ?? 14);
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const dir = join(root, String(args.dir ?? 'content/middlegame'));
  const eng = await loadNodeEngine();
  try {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const doc = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { items: Array<{ id: string; positions: Array<{ id: string; fen: string; best_move?: string; prelude?: string[] }> }> };
      for (const it of doc.items) for (const p of it.positions) {
        if (!p.best_move) continue;
        let fen = p.fen;
        if (p.prelude?.length) { const r = playLine(p.fen, p.prelude); if (r.ok) fen = r.finalFen; }
        const deep = await eng.analyse(fen, { depth, multiPv: 4 });
        const shallow = await eng.analyse(fen, { depth: 2, multiPv: 1 });
        const pos = positionFromFen(fen);
        const top = deep.lines[0]!;
        const mate1 = top.mate === 1;
        const sh = shallow.lines[0]!.moves[0];
        const bestUci = playLine(fen, [p.best_move]);
        const bu = bestUci.ok ? bestUci.steps[0]!.uci : '';
        const flags: string[] = [];
        if (mate1) flags.push('MATE1');
        if (freeCapture(fen, p.best_move)) flags.push('FREE_CAPTURE');
        if (sh === bu) flags.push('SHALLOW_FINDS_IT');
        const gap = deep.lines.length > 1 ? (top.cp ?? 1000) - (deep.lines[1]!.cp ?? 1000) : 9999;
        const nGood = deep.lines.filter((l) => (l.cp ?? 1000) >= (top.cp ?? 1000) - 40).length;
        console.log(`${flags.length ? '!!' : '  '} ${f.replace('.json', '')}/${it.id}/${p.id} legal=${pos.allDests().size} gap=${gap} good=${nGood} ${flags.join(',')}`);
      }
    }
  } finally { await eng.quit(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
