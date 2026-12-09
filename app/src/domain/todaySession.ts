// Today's training picker: one pure function decides what the single "Start today's training" button opens.
// Order: measure the level first; then the next unfinished step of today's plan; when the plan is done (or it is a rest
// day) fall back to whatever is due (mistakes, opening reviews) and finally to plain puzzles.
import type { RouteName, SessionStepKind } from '../ui/services';

export interface TodaySessionInput {
  calibrated: boolean;
  restDay: boolean;
  steps: { kind: SessionStepKind; title: string; done: boolean; target: RouteName }[];
  journalDue: number;
  openingsDue: number;
}

export interface TodayPick {
  /** Where the button goes. */
  route: RouteName;
  /** Optional section inside that screen. */
  tab?: string;
  /** Plain name of what is next, shown under the button. */
  title: string;
  /** Plan step this opens (null for extras). Passed on as a param; the step is ticked only when its work is finished (ui/useStepCompletion.ts). */
  stepKind: SessionStepKind | null;
  phase: 'CALIBRATE' | 'PLAN' | 'EXTRA' | 'REST';
}

const STEP_TAB: Partial<Record<SessionStepKind, string>> = { WARMUP: 'warmup' };

export function pickTodaySession(i: TodaySessionInput): TodayPick {
  if (!i.calibrated) return { route: 'calibration', title: 'Check your level', stepKind: null, phase: 'CALIBRATE' };
  if (!i.restDay) {
    const next = i.steps.find((s) => !s.done);
    if (next) {
      const tab = STEP_TAB[next.kind];
      return { route: next.target, ...(tab ? { tab } : {}), title: next.title, stepKind: next.kind, phase: 'PLAN' };
    }
  }
  const phase = i.restDay ? 'REST' : 'EXTRA';
  if (i.journalDue > 0) return { route: 'tactics', tab: 'journal', title: 'Redo your mistakes', stepKind: null, phase };
  if (i.openingsDue > 0) return { route: 'openings', tab: 'srs', title: 'Review your openings', stepKind: null, phase };
  return { route: 'tactics', tab: 'ladder', title: 'Solve puzzles', stepKind: null, phase };
}
