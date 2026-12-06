// Adaptive opponent ("start hard, adapt to me"): recent results -> engine ladder step. Pure and deterministic.
//
// The player never picks a difficulty. The opponent starts strong for the player's rating and moves along one number,
// the OFFSET (Elo points above the player's rating): a win raises it a lot, a draw a little, a loss lowers it only slightly.
// The offset is not stored anywhere: it is recomputed from the player's recent completed games (the games table is
// the persistence), so it survives restarts, backups and restores without a migration.
import type { Color, EngineProfile } from '../shared/types';

export type GameOutcome = 'WIN' | 'DRAW' | 'LOSS';

export const START_OFFSET = 300;
export const MIN_OFFSET = 100;
export const MAX_OFFSET = 1100;
export const OFFSET_DELTA: Record<GameOutcome, number> = { WIN: 100, DRAW: 20, LOSS: -40 };
/** How many of the latest completed games count. */
export const HISTORY_GAMES = 20;

export interface AdaptiveOpponent {
  profile: EngineProfile;
  /** Elo cap passed to the engine (undefined = full strength). */
  strengthCap: number | undefined;
  offset: number;
  /** Rounded, for display only. */
  approxElo: number;
}

export function nextOffset(offset: number, outcome: GameOutcome): number {
  return Math.min(MAX_OFFSET, Math.max(MIN_OFFSET, offset + OFFSET_DELTA[outcome]));
}

/** Oldest -> newest. */
export function offsetFromOutcomes(outcomes: readonly GameOutcome[], start = START_OFFSET): number {
  return outcomes.slice(-HISTORY_GAMES).reduce(nextOffset, start);
}

export function outcomeOf(game: { result: string; playerColor: Color }): GameOutcome | null {
  if (game.result === '1/2-1/2') return 'DRAW';
  if (game.result !== '1-0' && game.result !== '0-1') return null;
  return (game.result === '1-0') === (game.playerColor === 'WHITE') ? 'WIN' : 'LOSS';
}

interface HistoryGame { mode: string | null; engineProfile: string; status: string; result: string; playerColor: Color; startedAt: string }

/** Games that count: finished standard games against the ladder engine (not calibration, imports or special modes). */
export function outcomesFromGames(games: readonly HistoryGame[]): GameOutcome[] {
  return [...games]
    .filter((g) => g.status === 'COMPLETED' && g.mode === 'SPARRING' && g.engineProfile.startsWith('LADDER_'))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((g) => outcomeOf(g))
    .filter((o): o is GameOutcome => o !== null);
}

/** Maps the offset onto the existing engine ladder profiles. */
export function opponentFor(ratingIn: number, offset: number): AdaptiveOpponent {
  const rating = Number.isFinite(ratingIn) ? ratingIn : 1608; // a corrupt rating must never reach the engine cap
  if (!Number.isFinite(offset)) offset = 300;
  const o = Math.min(MAX_OFFSET, Math.max(MIN_OFFSET, Math.round(offset)));
  if (o <= 150) return { profile: 'LADDER_SPARRING_HUMANLIKE', strengthCap: rating + o, offset: o, approxElo: rating + o };
  if (o <= 600) return { profile: 'LADDER_CLUB_PLUS', strengthCap: rating + o, offset: o, approxElo: rating + o };
  if (o <= 900) return { profile: 'LADDER_MASTER', strengthCap: 2400, offset: o, approxElo: 2400 };
  return { profile: 'LADDER_HARD_APEX', strengthCap: undefined, offset: o, approxElo: 2800 };
}
