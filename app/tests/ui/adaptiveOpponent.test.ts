import { HISTORY_GAMES, MAX_OFFSET, MIN_OFFSET, START_OFFSET, nextOffset, offsetFromOutcomes, opponentFor, outcomeOf, outcomesFromGames, type GameOutcome } from '../../src/domain/adaptiveOpponent';

const W: GameOutcome = 'WIN'; const D: GameOutcome = 'DRAW'; const L: GameOutcome = 'LOSS';

describe('adaptive opponent rule', () => {
  it('starts strong: above the player rating, on a real ladder profile', () => {
    const o = opponentFor(1608, START_OFFSET);
    expect(o.profile).toBe('LADDER_CLUB_PLUS');
    expect(o.strengthCap).toBe(1908);
    expect(o.approxElo).toBeGreaterThan(1608);
  });

  it('gets harder after wins, much more than it softens after a loss', () => {
    expect(nextOffset(300, 'WIN')).toBeGreaterThan(300);
    expect(nextOffset(300, 'LOSS')).toBeLessThan(300);
    expect(nextOffset(300, 'WIN') - 300).toBeGreaterThan(2 * (300 - nextOffset(300, 'LOSS')));
    expect(nextOffset(300, 'DRAW')).toBeGreaterThanOrEqual(300);
  });

  it('is clamped: never easier than the floor, never above the ceiling', () => {
    expect(offsetFromOutcomes(Array(30).fill(L))).toBe(MIN_OFFSET);
    expect(offsetFromOutcomes(Array(30).fill(W))).toBe(MAX_OFFSET);
    expect(opponentFor(1600, MIN_OFFSET).approxElo).toBeGreaterThan(1600);
  });

  it('walks up the engine ladder as the player keeps winning', () => {
    const profiles: string[] = [];
    let off = START_OFFSET;
    for (let i = 0; i < 9; i++) { profiles.push(opponentFor(1600, off).profile); off = nextOffset(off, 'WIN'); }
    expect(profiles[0]).toBe('LADDER_CLUB_PLUS');
    expect(profiles).toContain('LADDER_MASTER');
    expect(profiles[profiles.length - 1]).toBe('LADDER_HARD_APEX');
    expect(opponentFor(1600, MAX_OFFSET).strengthCap).toBeUndefined();
  });

  it('only the latest games count and the result is deterministic', () => {
    const old = Array(HISTORY_GAMES).fill(W);
    expect(offsetFromOutcomes([...old, ...Array(HISTORY_GAMES).fill(L)])).toBe(MIN_OFFSET);
    expect(offsetFromOutcomes([W, L, D])).toBe(offsetFromOutcomes([W, L, D]));
    expect(offsetFromOutcomes([])).toBe(START_OFFSET);
  });

  it('outcomeOf reads the result from the player side', () => {
    expect(outcomeOf({ result: '1-0', playerColor: 'WHITE' })).toBe('WIN');
    expect(outcomeOf({ result: '1-0', playerColor: 'BLACK' })).toBe('LOSS');
    expect(outcomeOf({ result: '1/2-1/2', playerColor: 'BLACK' })).toBe('DRAW');
    expect(outcomeOf({ result: '*', playerColor: 'WHITE' })).toBeNull();
  });

  it('only finished standard ladder games count (not calibration, special modes or unfinished games), oldest first', () => {
    const g = (over: Partial<Parameters<typeof outcomesFromGames>[0][number]>) => ({ mode: 'SPARRING', engineProfile: 'LADDER_CLUB_PLUS', status: 'COMPLETED', result: '1-0', playerColor: 'WHITE' as const, startedAt: '2026-01-02', ...over });
    const out = outcomesFromGames([
      g({ startedAt: '2026-01-03', result: '0-1' }), g({ startedAt: '2026-01-01' }), g({ mode: 'CALIBRATION' }), g({ mode: 'SWINDLE' }),
      g({ status: 'ACTIVE', result: '*' }), g({ mode: null, engineProfile: 'LADDER_CLUB_PLUS' }), g({ engineProfile: 'BOA' }),
    ]);
    expect(out).toEqual(['WIN', 'LOSS']);
  });
});
