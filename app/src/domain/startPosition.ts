// Standard-start test shared by the analysis pipeline, the KPI queries and the PGN export (audit M1).
//
// "Move 15" statistics (eval at move 15, clock reserve at move 15, middlegame blunder counts, impulsive-blitz flags, stamina buckets, the
// Opening Vulnerability Radar) describe how a player handles a game that began at the standard start. Games that start from a set-up
// position (Opening-to-Middlegame Bridge, endgame practice, banded Swindle / Conversion / Torture starts, imported games with a FEN
// header) would put "move 15" at an arbitrary point of the position, so they are excluded from those numbers.
export const STANDARD_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const STANDARD_FOUR = STANDARD_START_FEN.split(' ').slice(0, 4).join(' ');

/** True when `fen` is the standard initial position (board, side to move, castling and en passant; the move counters are ignored). */
export function isStandardStart(fen: string | null | undefined): boolean {
  return !!fen && fen.trim().split(/\s+/).slice(0, 4).join(' ') === STANDARD_FOUR;
}

/**
 * SQL fragment for the same test on a games row (alias optional): `starting_fen` is the standard start. Case-SENSITIVE (SQLite LIKE is
 * not, so a colour-flipped placement would have matched): exact comparison of the first four fields, counters ignored.
 */
export const STANDARD_START_SQL = (alias = '') => {
  const col = `${alias ? `${alias}.` : ''}starting_fen`;
  return `(${col} = '${STANDARD_FOUR}' OR ${col} GLOB '${STANDARD_FOUR} *')`;
};

/** Full-move number shown for ply `ply` (1-based) of a game that starts from `startingFen`. */
export function fullMoveNumberAtPly(startingFen: string, ply: number): number {
  const f = startingFen.trim().split(/\s+/);
  const start = Number.parseInt(f[5] ?? '1', 10);
  const first = Number.isFinite(start) && start > 0 ? start : 1;
  return f[1] === 'b' ? first + Math.floor(ply / 2) : first + Math.floor((ply - 1) / 2);
}

/** True when ply `ply` (1-based) of a game that starts from `startingFen` is played by White (a FEN start with Black to move flips the parity). */
export function isWhitePly(startingFen: string, ply: number): boolean {
  const blackFirst = startingFen.trim().split(/\s+/)[1] === 'b';
  return blackFirst ? ply % 2 === 0 : ply % 2 === 1;
}

/** "12." for a White move, "12…" for a Black move, at ply `ply` of a game starting from `startingFen`. */
export function moveLabelAtPly(startingFen: string, ply: number): string {
  return `${fullMoveNumberAtPly(startingFen, ply)}${isWhitePly(startingFen, ply) ? '.' : '…'}`;
}

/** BRD BO-03: a "middlegame (Moves 13-35)" blunder = middlegame phase AND the position's fullmove number is within 13..35 (sponsor-confirmed 29 Nov 2026). */
export function isMiddlegameWindowBlunder(phase: string, tier: string, fenBefore: string): boolean {
  if (phase !== 'MIDDLEGAME' || tier !== 'BLUNDER') return false;
  const fullmove = Number(fenBefore.split(' ')[5]);
  return Number.isInteger(fullmove) && fullmove >= 13 && fullmove <= 35;
}
