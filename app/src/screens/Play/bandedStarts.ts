// Eval-banded start positions for Swindle, Conversion and Asymmetric Torture (H-9).
// Data: content/modes/_banded_starts.json, produced by tools/build_banded_starts.ts. Every position was checked with
// Stockfish at build time to lie inside its band from the PLAYER's view (the player is the side to move), for BOTH colours.
import data from '../../../../content/modes/_banded_starts.json';
import type { Color } from '../../shared/types';

export type BandedMode = 'SWINDLE' | 'CONVERSION' | 'TORTURE';
export interface BandedStart { id: string; mode: BandedMode; fen: string; evalCp: number; depth: number; summary: string; source: string }

interface FileShape {
  entries: Array<{ id: string; mode: BandedMode; source: string; summary: string; placements: Record<Color, { fen: string; evalCp: number; depth: number }> }>;
}

export function bandedStartsFor(mode: BandedMode, color: Color): BandedStart[] {
  return (data as unknown as FileShape).entries.filter((e) => e.mode === mode).map((e) => ({ id: e.id, mode, fen: e.placements[color].fen, evalCp: e.placements[color].evalCp, depth: e.placements[color].depth, summary: e.summary, source: e.source }));
}

/** A random verified start for `mode` and the player's colour (never the same one twice in a row when `avoidId` is given). */
export function pickBandedStart(mode: BandedMode, color: Color, avoidId?: string, rng: () => number = Math.random): BandedStart | null {
  const all = bandedStartsFor(mode, color);
  const pool = all.length > 1 && avoidId ? all.filter((s) => s.id !== avoidId) : all;
  return pool.length ? pool[Math.floor(rng() * pool.length)]! : null;
}
