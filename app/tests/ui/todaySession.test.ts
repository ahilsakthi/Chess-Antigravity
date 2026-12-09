import { pickTodaySession, type TodaySessionInput } from '../../src/domain/todaySession';

const steps = (done: boolean[]): TodaySessionInput['steps'] => [
  { kind: 'WARMUP', title: 'Warm-up', done: done[0]!, target: 'tactics' },
  { kind: 'FOCUS', title: 'Opening drills', done: done[1]!, target: 'openings' },
  { kind: 'SPARRING', title: 'Play a game', done: done[2]!, target: 'play' },
  { kind: 'REVIEW', title: 'Review', done: done[3]!, target: 'review' },
];
const base: TodaySessionInput = { restDay: false, steps: steps([false, false, false, false]), journalDue: 0, openingsDue: 0 };

describe("Today's session picker", () => {
  it('never asks for the level check first: a brand-new player (nothing done) goes straight to the plan (D-29)', () => {
    const r = pickTodaySession(base);
    expect(r).toMatchObject({ route: 'tactics', phase: 'PLAN', stepKind: 'WARMUP' });
    expect(r.route).not.toBe('calibration');
  });

  it('follows the next unfinished step of the plan, in plan order', () => {
    expect(pickTodaySession(base)).toMatchObject({ route: 'tactics', tab: 'warmup', stepKind: 'WARMUP', phase: 'PLAN' });
    expect(pickTodaySession({ ...base, steps: steps([true, false, false, false]) })).toMatchObject({ route: 'openings', stepKind: 'FOCUS' });
    expect(pickTodaySession({ ...base, steps: steps([true, true, false, false]) })).toMatchObject({ route: 'play', stepKind: 'SPARRING' });
    expect(pickTodaySession({ ...base, steps: steps([true, true, true, false]) })).toMatchObject({ route: 'review', stepKind: 'REVIEW' });
  });

  it('when the plan is done: mistakes first, then due openings, then puzzles', () => {
    const done = steps([true, true, true, true]);
    expect(pickTodaySession({ ...base, steps: done, journalDue: 3, openingsDue: 5 })).toMatchObject({ route: 'tactics', tab: 'journal', phase: 'EXTRA', stepKind: null });
    expect(pickTodaySession({ ...base, steps: done, openingsDue: 5 })).toMatchObject({ route: 'openings', tab: 'srs' });
    expect(pickTodaySession({ ...base, steps: done })).toMatchObject({ route: 'tactics', tab: 'ladder' });
  });

  it('on a rest day it offers only light practice and never ticks off a plan step', () => {
    const r = pickTodaySession({ ...base, restDay: true, openingsDue: 2 });
    expect(r).toMatchObject({ phase: 'REST', route: 'openings', stepKind: null });
  });
});
