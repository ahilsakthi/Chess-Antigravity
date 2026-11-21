// Chess helpers for build-time tools (chessops 0.15.1). Never shipped in the app.
import { parseFen, makeFen, INITIAL_FEN } from 'chessops/fen';
import { Chess } from 'chessops/chess';
import { parseSan, makeSanAndPlay } from 'chessops/san';
import { makeUci, parseUci } from 'chessops/util';
import type { PvLine } from '../../app/src/shared/types.ts';

export { INITIAL_FEN };

export type Side = 'WHITE' | 'BLACK';

/** Parses a FEN into a legal chessops position or throws an Error with a readable reason. */
export function positionFromFen(fen: string): Chess {
  const setup = parseFen(fen.trim());
  if (setup.isErr) throw new Error(`invalid FEN (${setup.error.message}): ${fen}`);
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) throw new Error(`illegal position (${pos.error.message}): ${fen}`);
  return pos.value;
}

export function sideToMove(pos: Chess): Side {
  return pos.turn === 'white' ? 'WHITE' : 'BLACK';
}

export function fenOf(pos: Chess): string {
  return makeFen(pos.toSetup());
}

/** First four FEN fields (board, turn, castling, legal en-passant square only). Used as tablebase/cache key. */
export function normalizeFen(fen: string): string {
  const pos = positionFromFen(fen);
  return fenOf(pos).split(' ').slice(0, 4).join(' ');
}

/** Strips annotation glyphs and move numbers from an author-written SAN token. */
export function cleanSan(san: string): string {
  return san.trim().replace(/^\d+\.(\.\.)?/, '').replace(/[!?]+$/, '').replace(/[!?]+(?=[+#]?$)/, '');
}

/** SAN without check/mate suffix, for prose comparisons. */
export function bareSan(san: string): string {
  return cleanSan(san).replace(/[+#]+$/, '').replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');
}

export interface PlayedStep {
  fenBefore: string;
  san: string; // canonical SAN as produced by chessops
  uci: string;
  fenAfter: string;
  mover: Side;
}

export interface LineResult {
  ok: boolean;
  steps: PlayedStep[];
  finalFen: string;
  /** Present when ok = false. */
  error?: { index: number; move: string; fen: string; reason: string };
}

/** Plays a SAN (or UCI) move; returns undefined when illegal/unparseable. */
export function playMove(pos: Chess, token: string): { san: string; uci: string } | undefined {
  const t = cleanSan(token);
  let move = parseSan(pos, t);
  if (!move && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(t)) {
    const m = parseUci(t);
    if (m && pos.isLegal(m)) move = m;
  }
  if (!move) return undefined;
  const uci = makeUci(move);
  const san = makeSanAndPlay(pos, move);
  return { san, uci };
}

/** Plays a sequence of SAN/UCI moves from `fen`, stopping at the first illegal move. */
export function playLine(fen: string, moves: readonly string[]): LineResult {
  let pos: Chess;
  try { pos = positionFromFen(fen); } catch (e) {
    return { ok: false, steps: [], finalFen: fen, error: { index: -1, move: '', fen, reason: (e as Error).message } };
  }
  const steps: PlayedStep[] = [];
  for (let i = 0; i < moves.length; i++) {
    const fenBefore = fenOf(pos);
    const mover = sideToMove(pos);
    const token = moves[i]!;
    const r = playMove(pos, token);
    if (!r) {
      return { ok: false, steps, finalFen: fenBefore, error: { index: i, move: token, fen: fenBefore, reason: `illegal or unparseable move "${token}"` } };
    }
    steps.push({ fenBefore, san: r.san, uci: r.uci, fenAfter: fenOf(pos), mover });
  }
  return { ok: true, steps, finalFen: fenOf(pos) };
}

/** Converts a UCI PV to SAN (stops at the first illegal move). */
export function uciLineToSan(fen: string, uciMoves: readonly string[]): string[] {
  const r = playLine(fen, uciMoves);
  return r.steps.map((s) => s.san);
}

export function pieceCount(pos: Chess): number {
  return pos.board.occupied.size();
}

export function hasCastlingRights(pos: Chess): boolean {
  return pos.castles.castlingRights.nonEmpty();
}

/** Material counts per side, excluding kings. */
export function material(pos: Chess): Record<Side, Record<'p' | 'n' | 'b' | 'r' | 'q', number>> {
  const out: Record<Side, Record<'p' | 'n' | 'b' | 'r' | 'q', number>> = {
    WHITE: { p: 0, n: 0, b: 0, r: 0, q: 0 }, BLACK: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  const roles = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q' } as const;
  for (const sq of pos.board.occupied) {
    const pc = pos.board.get(sq)!;
    if (pc.role === 'king') continue;
    out[pc.color === 'white' ? 'WHITE' : 'BLACK'][roles[pc.role]]++;
  }
  return out;
}

/**
 * True when the two sides' non-pawn material differs in KIND (e.g. Q v R+B, 2R v Q, R v B+N),
 * i.e. a genuine material imbalance rather than one side simply being a piece up of the same set.
 */
export function hasPieceImbalance(pos: Chess): boolean {
  const m = material(pos);
  const kinds = ['n', 'b', 'r', 'q'] as const;
  let whiteHasExtra = false, blackHasExtra = false;
  for (const k of kinds) {
    // treat N and B as the same "minor" class for the imbalance test
    if (k === 'n' || k === 'b') continue;
    if (m.WHITE[k] > m.BLACK[k]) whiteHasExtra = true;
    if (m.BLACK[k] > m.WHITE[k]) blackHasExtra = true;
  }
  const wMinor = m.WHITE.n + m.WHITE.b, bMinor = m.BLACK.n + m.BLACK.b;
  if (wMinor > bMinor) whiteHasExtra = true;
  if (bMinor > wMinor) blackHasExtra = true;
  return whiteHasExtra && blackHasExtra;
}

// ------------------------------------------------------------------ evaluation maths (BRD §3.1)
export const MATE_CP = 1000;

/** Lichess-calibrated win probability, 0..100, for the side the cp value belongs to. */
export function winProb(cp: number): number {
  const c = Math.max(-MATE_CP, Math.min(MATE_CP, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** Score of a PV line from the side-to-move perspective in centipawns (mate mapped to ±1000). */
export function lineCp(line: Pick<PvLine, 'cp' | 'mate'>): number {
  if (line.mate !== null && line.mate !== undefined) return line.mate > 0 ? MATE_CP : -MATE_CP;
  return Math.max(-MATE_CP, Math.min(MATE_CP, line.cp ?? 0));
}

/** Near-equal band (BRD §3.1/FR-COACH-06). */
export const NEAR_EQUAL_DW = 3.0;
/** Only-move gap (FR-MID-05). */
export const ONLY_MOVE_GAP_CP = 250;
/** Mistake threshold used to confirm "wrong move" claims (BRD §3.1: ΔW ≥ 7% = Inaccuracy or worse). */
export const WRONG_MOVE_DW = 7.0;
