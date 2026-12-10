// Small chessops helpers used by the board UI and the demo services (UI-local, no domain logic).
import { Chess, makeUci, parseUci, type Position } from 'chessops';
import { parseFen, makeFen, INITIAL_FEN } from 'chessops/fen';
import { makeSan, parseSan } from 'chessops/san';
import { chessgroundDests } from 'chessops/compat';
import type { Color } from '../shared/types';

export const START_FEN = INITIAL_FEN;
export type CgColor = 'white' | 'black';

export function position(fen: string): Position | null {
  const setup = parseFen(fen);
  if (setup.isErr) return null;
  const pos = Chess.fromSetup(setup.value);
  return pos.isErr ? null : pos.value;
}

export function legalDests(fen: string): Map<string, string[]> {
  const pos = position(fen);
  return pos ? (chessgroundDests(pos) as Map<string, string[]>) : new Map();
}

export function turnOf(fen: string): Color { return fen.split(' ')[1] === 'b' ? 'BLACK' : 'WHITE'; }
export function toCg(c: Color): CgColor { return c === 'WHITE' ? 'white' : 'black'; }
export function isCheck(fen: string): boolean { return position(fen)?.isCheck() ?? false; }

/** Applies a UCI move if legal; returns null for illegal input (NFR-VALID). */
export function applyUci(fen: string, uci: string): { fen: string; san: string } | null {
  const pos = position(fen);
  const move = parseUci(uci);
  if (!pos || !move || !pos.isLegal(move)) return null;
  const san = makeSan(pos, move);
  pos.play(move);
  return { fen: makeFen(pos.toSetup()), san };
}

export function sanToUci(fen: string, san: string): string | null {
  const pos = position(fen);
  if (!pos) return null;
  const move = parseSan(pos, san.trim());
  return move ? makeUci(move) : null;
}

export function uciLineToSan(fen: string, ucis: string[]): string[] {
  const out: string[] = [];
  let cur = fen;
  for (const u of ucis) {
    const r = applyUci(cur, u);
    if (!r) break;
    out.push(r.san);
    cur = r.fen;
  }
  return out;
}

export function sanLineToUci(fen: string, sans: string[]): string[] {
  const out: string[] = [];
  let cur = fen;
  for (const s of sans) {
    const u = sanToUci(cur, s);
    if (!u) break;
    const r = applyUci(cur, u);
    if (!r) break;
    out.push(u);
    cur = r.fen;
  }
  return out;
}

/** Board move → UCI, auto-promoting to a queen (underpromotion via the keypad, e.g. "e8=N"). */
export function boardMoveToUci(fen: string, orig: string, dest: string): string {
  const pos = position(fen);
  const sq = parseUci(orig + dest);
  if (pos && sq && 'from' in sq) {
    const piece = pos.board.get(sq.from);
    const lastRank = dest[1] === '8' || dest[1] === '1';
    if (piece?.role === 'pawn' && lastRank) return orig + dest + 'q';
  }
  return orig + dest;
}

/** True when a pawn is moving to the last rank: the player must choose which piece it becomes (Q, R, B or N). */
export function isPromotion(fen: string, orig: string, dest: string): boolean {
  const pos = position(fen);
  const sq = parseUci(orig + dest);
  if (!pos || !sq || !('from' in sq)) return false;
  return pos.board.get(sq.from)?.role === 'pawn' && (dest[1] === '8' || dest[1] === '1');
}

export function legalUciMoves(fen: string): string[] {
  const out: string[] = [];
  for (const [from, tos] of legalDests(fen)) for (const to of tos) out.push(boardMoveToUci(fen, from, to));
  return out;
}

export function isGameOver(fen: string): 'CHECKMATE' | 'STALEMATE' | 'INSUFFICIENT_MATERIAL' | null {
  const pos = position(fen);
  if (!pos) return null;
  if (pos.isCheckmate()) return 'CHECKMATE';
  if (pos.isStalemate()) return 'STALEMATE';
  if (pos.isInsufficientMaterial()) return 'INSUFFICIENT_MATERIAL';
  return null;
}

export function pieceCount(fen: string): number { return (fen.split(' ')[0] ?? '').replace(/[^a-zA-Z]/g, '').length; }
export function moveNumberOf(fen: string): number { return Number(fen.split(' ')[5] ?? '1') || 1; }
