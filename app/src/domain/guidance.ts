// What a learner is told under the board: one state line about whose turn it is, and one watch line about the
// thing most worth noticing in this position. Both are short, plain sentences a ten-year-old can act on, and a
// watch line is only ever shown when it is true of the position in front of them.
import { Chess } from 'chessops/chess';
import { attacks } from 'chessops/attacks';
import { parseFen } from 'chessops/fen';
import { SquareSet } from 'chessops/squareSet';
import type { Color as Side, Role } from 'chessops/types';

type Me = 'WHITE' | 'BLACK';
const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
const ROLES: Role[] = ['queen', 'rook', 'bishop', 'knight', 'pawn'];

const mine = (me: Me): Side => (me === 'WHITE' ? 'white' : 'black');
const theirs = (me: Me): Side => (me === 'WHITE' ? 'black' : 'white');

function position(fen: string) {
  const parsed = parseFen(fen).unwrap();
  return { setup: parsed, pos: Chess.fromSetup(parsed).unwrap() };
}

/** Material balance for `me`, in pawns, from the pieces on the board. */
export function material(fen: string, me: Me): number {
  const { pos } = position(fen);
  let score = 0;
  for (const role of ROLES) score += (pos.board.pieces(mine(me), role).size() - pos.board.pieces(theirs(me), role).size()) * VALUE[role];
  return score;
}

/** Every square the given side attacks. */
function attacked(pos: Chess, by: Side): SquareSet {
  let all = SquareSet.empty();
  for (const [sq, piece] of pos.board) if (piece.color === by) all = all.union(attacks(piece, sq, pos.board.occupied));
  return all;
}

/** The watch line: the first thing that is true and worth saying, or null when nothing stands out. */
export function watchLine(fen: string, me: Me): string | null {
  const { pos } = position(fen);
  const my = mine(me); const them = theirs(me);
  const theirAttacks = attacked(pos, them);

  for (const q of pos.board.pieces(my, 'queen')) {
    if (theirAttacks.has(q)) return 'Your queen is being attacked. Move her or defend her.';
  }

  const myAttacks = attacked(pos, my);
  const defended = attacked(pos, them);
  for (const sq of pos.board[them]) {
    if (!myAttacks.has(sq) || defended.has(sq)) continue;
    const piece = pos.board.get(sq);
    if (!piece || piece.role === 'king' || piece.role === 'pawn') continue;
    return `One of their ${piece.role}s is not defended. You can take it.`;
  }

  const balance = material(fen, me);
  if (balance >= 5) return 'You have more pieces. Swapping pieces helps you win.';
  if (balance <= -5) return 'You are behind. Keep the pieces on and stay patient.';

  const theirBareKing = pos.board[them].diff(pos.board.king).isEmpty();
  if (pos.board.pieces(my, 'queen').nonEmpty() && theirBareKing) {
    return 'Push their king to the edge. Do not take their last piece, that is a draw.';
  }
  return null;
}

/** The state line: whose move it is, in words, plus the one situation that changes what to do. */
export function stateLine(i: { fen: string; playerColor: Me; thinking: boolean; firstMove?: boolean; msLeft?: number | null; over?: 'won' | 'lost' | 'drawn' | null }): string {
  if (i.over === 'won') return 'Checkmate. You won.';
  if (i.over === 'lost') return 'Checkmate. They got you this time.';
  if (i.over === 'drawn') return 'It is a draw.';
  if (i.thinking) return 'They are thinking…';
  if (i.firstMove) return i.playerColor === 'WHITE' ? 'You go first. Move a pawn or a knight.' : 'They moved first. Now it is your turn.';
  const { pos } = position(i.fen);
  if (pos.isCheck()) return 'Your king is in check. You must block, move it, or take the piece.';
  if (i.msLeft !== null && i.msLeft !== undefined && i.msLeft <= 10_000) return '10 seconds left. Move something safe.';
  return 'Your move.';
}

/** The goal line for an endgame drill: what winning looks like here, in one sentence. */
export function endgameGoal(fen: string, me: Me): string {
  const { pos } = position(fen);
  const my = mine(me); const them = theirs(me);
  const theirBareKing = pos.board[them].diff(pos.board.king).isEmpty();
  const balance = material(fen, me);
  if (theirBareKing && pos.board.pieces(my, 'queen').nonEmpty()) return 'Win. You have a queen, they only have a king.';
  if (theirBareKing && pos.board.pieces(my, 'rook').nonEmpty()) return 'Win. You have a rook, they only have a king.';
  if (balance > 0) return 'Win. You have more pieces, so go for mate.';
  if (balance === 0) return 'Hold on. Nobody can win easily, so make it a draw.';
  return 'Hold on. You are behind, so hold the draw.';
}
