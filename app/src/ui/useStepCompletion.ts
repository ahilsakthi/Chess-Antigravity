// One rule for "a plan step counts only once the work is finished" (sponsor decision, PM-08).
//
// Today's big button never ticks anything. Each screen that does the work of a plan step calls `finish` (directly or via
// `useItemCounter`) the moment the work is genuinely finished. The rule, the same for every screen:
//   1. Only a real plan day counts: on a rest day nothing is ticked (rest-day practice is an extra, not a step).
//   2. The step must exist in today's plan and not be done yet. That makes it idempotent: a second finish, a re-entry or a
//      repeat of the same work changes nothing.
//   3. A FOCUS step is shared by several screens, so the finishing screen names its own route (`target`); work on another
//      screen than the plan's focus does not tick it.
//   4. It does NOT matter how the player got there. Coming from the Today button (params {from:'today', step}) and opening
//      the same screen from the Train or Play tab on the same day are equal: finished work is finished work. The `step`
//      param is informational only.
// "Finished" is defined per step in `FINISH_RULES` below and applied where the work happens. Leaving half-way never counts,
// because progress counters live in component state and are dropped when the player leaves the screen.
import { useCallback, useEffect, useRef } from 'react';
import type { RouteName, SessionStepKind } from './services';
import { useServices } from './ServicesContext';
import { MIN_PLAYER_MOVES } from '../domain/calibration';

/** What counts as finished, per step kind (kept here so docs, UI and tests share one table). */
export const FINISH_RULES = {
  /** WARMUP: five warm-up puzzles answered (right or wrong) in Puzzles > Warm-up. */
  warmupPuzzles: 5,
  /** FOCUS Tactics: ten puzzles answered in Solve, Repeat rounds or Missed puzzles, or in My mistakes. */
  tacticsItems: 10,
  /** FOCUS Middlegame: five exercises answered in any Middlegame section. */
  middlegameItems: 5,
  /** FOCUS Openings: at least this many opening lines drilled, and then the Practice session reaching its "Session complete" summary. */
  openingsLines: 1,
  /** A game counts when it is COMPLETED; resigning within the first ten moves of the player does not. */
  gameMinMovesOnResign: MIN_PLAYER_MOVES,
} as const;

/** True when a finished live game is real work (not an early resignation). */
export function gameCountsAsFinished(g: { status: string; terminationReason?: string; moves: { side: string }[]; playerColor: string }): boolean {
  if (g.status !== 'COMPLETED') return false;
  if (g.terminationReason === 'RESIGNATION') return g.moves.filter((m) => m.side === g.playerColor).length >= FINISH_RULES.gameMinMovesOnResign;
  return true;
}

export interface FinishOptions {
  /** Only count a step whose screen is this one (needed for FOCUS, whose screen depends on the day's focus). */
  target?: RouteName;
}

/**
 * Returns `finish(kinds, opts)`: ticks the first matching, not-yet-done step of today's plan. Never throws (a failed save
 * leaves the step open; the Plan screen's "Done" button still works). Resolves to the kind ticked, or null.
 */
export function useStepCompletion() {
  const s = useServices();
  const busy = useRef(new Set<string>());
  return useCallback(async (kinds: SessionStepKind | SessionStepKind[], opts: FinishOptions = {}): Promise<SessionStepKind | null> => {
    const want = Array.isArray(kinds) ? kinds : [kinds];
    const key = `${want.join(',')}:${opts.target ?? ''}`;
    if (busy.current.has(key)) return null;
    busy.current.add(key);
    try {
      const plan = await s.plans.today();
      if (plan.restDay) return null;
      const step = plan.steps.find((x) => want.includes(x.kind) && !x.done && (!opts.target || x.target === opts.target));
      if (!step) return null;
      await s.plans.completeStep(step.kind);
      return step.kind;
    } catch {
      return null;
    } finally {
      busy.current.delete(key);
    }
  }, [s]);
}

/**
 * A counter for "N items answered": call the returned function after each answered item. It fires `finish` exactly once
 * when the count reaches `needed`. The count is component state, so leaving the screen drops it.
 */
export function useItemCounter(needed: number, kinds: SessionStepKind | SessionStepKind[], opts: FinishOptions = {}) {
  const finish = useStepCompletion();
  const n = useRef(0);
  const target = opts.target;
  return useCallback(() => {
    n.current += 1;
    if (n.current === needed) void finish(kinds, target ? { target } : {});
  }, [finish, needed, kinds, target]);
}

/** Runs `fn` once when `when` first becomes true (and not again until it has gone false). */
export function useOnceWhen(when: boolean, fn: () => void) {
  const fired = useRef(false);
  useEffect(() => {
    if (when && !fired.current) { fired.current = true; fn(); }
    if (!when) fired.current = false;
  }, [when]); // eslint-disable-line react-hooks/exhaustive-deps
}
