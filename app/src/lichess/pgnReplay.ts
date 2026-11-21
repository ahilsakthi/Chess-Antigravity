// PGN mainline replay with chessops: SAN → UCI (standard e1g1 castling) + FEN before/after + %clk.
import { Chess, kingCastlesTo, makeSquare, makeUci, type Move, type NormalMove } from 'chessops';
import { castlingSide } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parseComment, parsePgn, startingPosition, type Game, type PgnNodeData } from 'chessops/pgn';
import { makeSan, parseSan } from 'chessops/san';
import type { Color } from '../shared/types';

export interface ReplayedMove {
  /** 1-based half-move index (1 = White's first move from the standard start). */
  ply: number;
  side: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  /** Remaining clock after the move, from [%clk], in ms. */
  clockMs: number | null;
}

export interface ReplayedGame {
  headers: Map<string, string>;
  startFen: string;
  moves: ReplayedMove[];
  finalFen: string;
}

export class PgnReplayError extends Error {}

/** UCI the way engines and Lichess write it (castling as king to its destination square). */
export function standardUci(pos: Chess, move: Move): string {
  const side = castlingSide(pos, move);
  if (side && 'from' in move) return makeSquare((move as NormalMove).from) + makeSquare(kingCastlesTo(pos.turn, side));
  return makeUci(move);
}

export function replayGame(game: Game<PgnNodeData>): ReplayedGame {
  const start = startingPosition(game.headers);
  if (start.isErr) throw new PgnReplayError(`Bad starting position: ${start.error.message}`);
  const pos = start.value as Chess;
  if (!(pos instanceof Chess)) throw new PgnReplayError('Only standard chess is supported');
  const startFen = makeFen(pos.toSetup());
  const moves: ReplayedMove[] = [];
  let ply = pos.turn === 'white' ? (pos.fullmoves - 1) * 2 : (pos.fullmoves - 1) * 2 + 1;
  for (const node of game.moves.mainline()) {
    const move = parseSan(pos, node.san);
    if (!move) throw new PgnReplayError(`Illegal move ${node.san} at ply ${ply + 1}`);
    const fenBefore = makeFen(pos.toSetup());
    const side: Color = pos.turn === 'white' ? 'WHITE' : 'BLACK';
    const uci = standardUci(pos, move);
    const san = makeSan(pos, move);
    pos.play(move);
    ply++;
    let clockMs: number | null = null;
    for (const c of node.comments ?? []) {
      const parsed = parseComment(c);
      if (parsed.clock !== undefined) { clockMs = Math.round(parsed.clock * 1000); break; }
    }
    moves.push({ ply, side, san, uci, fenBefore, fenAfter: makeFen(pos.toSetup()), clockMs });
  }
  return { headers: game.headers, startFen, moves, finalFen: makeFen(pos.toSetup()) };
}

export function parseAndReplay(pgnText: string): Array<{ game?: ReplayedGame; error?: string; index: number }> {
  return parsePgn(pgnText).map((g, index) => {
    try { return { game: replayGame(g), index }; } catch (e) { return { error: (e as Error).message, index }; }
  });
}

/** "600+5" → {initialSec: 600, incrementSec: 5}; "-", "?" or missing → 0/0. */
export function parseTimeControlHeader(tc: string | undefined): { initialSec: number; incrementSec: number } {
  const m = tc?.match(/^(\d+)(?:\+(\d+))?$/);
  if (!m) return { initialSec: 0, incrementSec: 0 };
  return { initialSec: Number(m[1]), incrementSec: Number(m[2] ?? 0) };
}

/** Time spent per move from remaining clocks: prev(side) − now + increment, clamped at 0. */
export function timeSpentMs(moves: ReplayedMove[], initialMs: number, incrementMs: number): Array<number | null> {
  const last: Record<Color, number> = { WHITE: initialMs, BLACK: initialMs };
  return moves.map((m) => {
    if (m.clockMs === null || initialMs <= 0) return null;
    const spent = Math.max(0, last[m.side] - m.clockMs + incrementMs);
    last[m.side] = m.clockMs;
    return spent;
  });
}
