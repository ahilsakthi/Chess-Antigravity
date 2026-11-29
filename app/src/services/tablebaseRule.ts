// BRD §3.1 Blunder rule: "dropping a tablebase win into a loss" is a Blunder whatever the engine win-probability drop says.
// Used by the analysis pipeline and the coach so both grade a move the same way.
//
// Limits (documented, deliberate):
//  - only positions in tablebase scope (<= 7 pieces, no castling rights, in BOTH the position before and after the move);
//  - only a true win ('win', wdl 2) turning into a true loss ('loss' for the mover); cursed wins / blessed losses are 50-move
//    draws in practice and stay graded by the win-probability drop (a win dropped to a draw is never auto-Blunder, BRD §3.1);
//  - uses the on-device cache (tablebase_verified) first; without a cached answer it needs a live Lichess answer within the
//    interactive 1.5 s budget. Offline, rate-limited or timed out => no verdict (false), never an error.
import type { TablebasePort } from '../shared/ports';

const MAX_PIECES = 7;

/** Cheap local scope check (mirrors lichess/tablebase.tablebaseEligible) so out-of-scope positions never reach the port. */
export function inTablebaseScope(fen: string): boolean {
  const [board = '', , castling = '-'] = fen.trim().split(/\s+/);
  if (castling !== '-') return false;
  const pieces = (board.match(/[pnbrqkPNBRQK]/g) ?? []).length;
  return pieces >= 2 && pieces <= MAX_PIECES;
}

/** True when the mover had a tablebase win in `fenBefore` and the opponent has one in `fenAfter`. */
export async function tablebaseWinToLoss(tb: TablebasePort | null | undefined, fenBefore: string, fenAfter: string): Promise<boolean> {
  if (!tb || !inTablebaseScope(fenBefore) || !inTablebaseScope(fenAfter)) return false;
  try {
    const before = await tb.probe(fenBefore, { interactive: true });
    if (!before || before.wdl !== 2) return false;
    const after = await tb.probe(fenAfter, { interactive: true });
    // After the move the opponent is to move: wdl 2 for them is a loss for the mover.
    return !!after && after.wdl === 2;
  } catch {
    return false;
  }
}
