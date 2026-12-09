// tools/harvest_positions.ts — authoring aid: engine self-play from a mainstream opening line, printing candidate
// training positions (only-move shots, or tough quiet decisions) so authors can pick HARD material for a 1600-2000
// player. It never writes content; every claim must still pass verify_content.ts.
//
// A candidate is kept when the best move scores >= --gap cp better than the 2nd best at --depth, is not a mate in
// one, not a recapture, not a capture of an undefended/larger piece, the side to move is not in check, and the
// 2-ply search does not already find it.
//
// Usage: node --experimental-strip-types tools/harvest_positions.ts --opening "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6"
//        [--plies 70] [--depth 12] [--gap 250] [--seed 1] [--minply 24]
import { fileURLToPath } from 'node:url';
import { loadNodeEngine } from './lib/engine.ts';
import { INITIAL_FEN, hasPieceImbalance, lineCp, playLine, positionFromFen, uciLineToSan } from './lib/chess.ts';
import { parseArgs } from './verify_content.ts';
import { parseUci, makeUci } from 'chessops/util';
import { attacks } from 'chessops/attacks';

void fileURLToPath;
const VAL: Record<string, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };

function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function freeOrRecapture(fen: string, uci: string, lastTo: string | null): boolean {
  const pos = positionFromFen(fen);
  const mv = parseUci(uci);
  if (!mv || !('from' in mv)) return false;
  const victim = pos.board.get(mv.to);
  const mover = pos.board.get(mv.from);
  if (!victim || !mover) return false;
  if (lastTo && makeUci({ from: mv.to, to: mv.to }).slice(0, 2) === lastTo) return true; // recapture on the last-moved square
  const after = pos.clone(); after.play(mv);
  let attacked = false;
  for (const sq of after.board[after.turn]) {
    const p = after.board.get(sq)!;
    if (attacks(p, sq, after.board.occupied).has(mv.to)) { attacked = true; break; }
  }
  return !attacked || VAL[victim.role]! > VAL[mover.role]!;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const depth = Number(args.depth ?? 12);
  const gap = Number(args.gap ?? 250);
  const plies = Number(args.plies ?? 70);
  const minPly = Number(args.minply ?? 24);
  const mode = String(args.mode ?? 'only');
  const pool = Number(args.pool ?? 30);
  const rand = rng(Number(args.seed ?? 1));
  const opening = String(args.opening ?? '').split(/\s+/).filter(Boolean);
  const start = playLine(INITIAL_FEN, opening);
  if (!start.ok) throw new Error(`illegal opening: ${JSON.stringify(start.error)}`);
  const eng = await loadNodeEngine();
  try {
    let fen = start.finalFen;
    const moves = [...opening];
    let lastTo: string | null = null;
    for (let ply = opening.length; ply < plies; ply++) {
      const pos = positionFromFen(fen);
      if (pos.isEnd()) break;
      const a = await eng.analyse(fen, { depth, multiPv: mode === "blunder" ? 6 : 3 });
      const top = a.lines[0]!;
      if (mode === 'imbalance' && ply >= minPly && !pos.isCheck() && hasPieceImbalance(pos) && Math.abs(lineCp(top)) <= 150 && pos.board.occupied.size() >= 14) {
        console.log(`IMBALANCE ply=${ply} cp=${lineCp(top)} best=${uciLineToSan(fen, [top.moves[0]!])[0]}\n  ${fen}\n  line: ${uciLineToSan(fen, top.moves.slice(0, 6)).join(' ')}\n  moves: ${moves.join(' ')}`);
      }
      if (mode === 'only' && a.lines.length > 1 && ply >= minPly && !pos.isCheck()) {
        const g = lineCp(top) - lineCp(a.lines[1]!);
        const best = top.moves[0]!;
        if (g >= gap && top.mate !== 1 && !freeOrRecapture(fen, best, lastTo) && Math.abs(lineCp(top)) < 900) {
          const sh = await eng.analyse(fen, { depth: 2, multiPv: 1 });
          if (sh.lines[0]!.moves[0] !== best) {
            console.log(`CANDIDATE ply=${ply} gap=${g} cp=${lineCp(top)} best=${uciLineToSan(fen, [best])[0]}\n  ${fen}\n  line: ${uciLineToSan(fen, top.moves.slice(0, 6)).join(' ')}\n  moves: ${moves.join(' ')}`);
          }
        }
      }
      if (mode === 'blunder' && ply >= minPly && a.lines.length >= 4) {
        // inject a plausible error (150-450 cp worse than best) and look for a hard punishing reply
        const bad = a.lines.filter((l, i) => i > 0 && lineCp(top) - lineCp(l) >= 120 && lineCp(top) - lineCp(l) <= 450 && lineCp(l) > -700);
        if (bad.length && rand() < 0.6) {
          const bl = bad[Math.floor(rand() * bad.length)]!;
          const bsan = uciLineToSan(fen, [bl.moves[0]!])[0]!;
          const br = playLine(fen, [bsan]);
          if (br.ok) {
            const bpos = positionFromFen(br.finalFen);
            if (!bpos.isEnd() && !bpos.isCheck()) {
              const ra = await eng.analyse(br.finalFen, { depth: Math.max(depth, 14), multiPv: 2 });
              if (ra.lines.length > 1) {
                const rg = lineCp(ra.lines[0]!) - lineCp(ra.lines[1]!);
                const rbest = ra.lines[0]!.moves[0]!;
                if (rg >= gap && ra.lines[0]!.mate !== 1 && !freeOrRecapture(br.finalFen, rbest, bl.moves[0]!.slice(2, 4)) && Math.abs(lineCp(ra.lines[0]!)) < 900) {
                  const sh = await eng.analyse(br.finalFen, { depth: 2, multiPv: 1 });
                  if (sh.lines[0]!.moves[0] !== rbest) {
                    console.log(`CANDIDATE ply=${ply + 1} gap=${rg} cp=${lineCp(ra.lines[0]!)} best=${uciLineToSan(br.finalFen, [rbest])[0]}\n  ${br.finalFen}\n  line: ${uciLineToSan(br.finalFen, ra.lines[0]!.moves.slice(0, 8)).join(' ')}\n  moves: ${[...moves, bsan].join(' ')}`);
                  }
                }
              }
            }
          }
        }
      }
      // choose among near-best moves for variety
      const cands = a.lines.filter((l) => lineCp(l) >= lineCp(top) - pool);
      const pick = cands[Math.floor(rand() * cands.length)]!;
      const mv = pick.moves[0]!;
      const san = uciLineToSan(fen, [mv])[0]!;
      const r = playLine(fen, [san]);
      if (!r.ok) break;
      lastTo = mv.slice(2, 4);
      moves.push(san);
      fen = r.finalFen;
    }
  } finally { await eng.quit(); }
}
main().catch((e) => { console.error(e); process.exit(2); });
