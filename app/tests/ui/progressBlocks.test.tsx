import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GoingWellNeedsWork, HowYouAreTrending, MistakesYouRepeat } from '../../src/screens/Progress/profileBlocks';
import { trendChange } from '../../src/domain/trends';
import type { WarRoomData } from '../../src/ui/services';

const NOW = Date.parse('2026-12-09T00:00:00Z');
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const base = (over: Partial<Record<string, unknown>> = {}) => ({
  days: 90, baselineDay: null, openingRadar: [], clockVsComplexity: [], stamina: [], kpis: [], readiness: 61,
  phaseMatrix: [{ phase: 'OPENING', quiet: 80, sharp: 70 }, { phase: 'ENDGAME', quiet: 40, sharp: 30 }],
  pareto: [{ theme: 'hanging pieces', pointsLost: 120, count: 9 }, { theme: 'missed forks', pointsLost: 40, count: 3 }],
  trends: {
    retention: [],
    puzzleRating: [{ date: day(35), value: 1500 }, { date: day(10), value: 1540 }, { date: day(0), value: 1560 }],
    sparringAccuracy: [{ date: day(35), value: 70 }, { date: day(10), value: 66 }, { date: day(0), value: 62 }],
    lichessRating: [],
  },
  ...over,
}) as unknown as WarRoomData;

describe('Progress blocks that came off Profile', () => {
  it('trendChange compares the latest value with the value a week / month ago', () => {
    const pts = [{ date: day(40), value: 1400 }, { date: day(20), value: 1450 }, { date: day(8), value: 1480 }, { date: day(0), value: 1500 }];
    expect(trendChange(pts, 7, NOW)).toEqual({ latest: 1500, delta: 20 });
    expect(trendChange(pts, 30, NOW)).toEqual({ latest: 1500, delta: 100 });
    expect(trendChange(pts.slice(0, 1), 7, NOW)).toBeNull();
  });

  it('how you are trending shows both windows per measure', () => {
    render(<HowYouAreTrending w={base()} now={NOW} />);
    expect(screen.getByText('How you are trending')).toBeTruthy();
    // puzzle rating 1500 (35 days ago) -> 1540 (10 days ago) -> 1560 (today)
    expect(screen.getByText('Up 60 this month')).toBeTruthy();
    expect(screen.getByText('Up 20 this week')).toBeTruthy();
    // game accuracy 70% -> 66% -> 62%
    expect(screen.getByText('Down 8% this month')).toBeTruthy();
    expect(screen.getByText('Down 4% this week')).toBeTruthy();
  });

  it('a measure with no month behind it is left out, and an empty block says what fills it', () => {
    const w = base({ trends: { retention: [], lichessRating: [], sparringAccuracy: [], puzzleRating: [{ date: day(2), value: 1500 }, { date: day(0), value: 1560 }] } });
    render(<HowYouAreTrending w={w} now={NOW} />);
    expect(screen.queryByText('How you are trending')).toBeNull();
    expect(screen.getByText(/They need a month of games behind them first/)).toBeTruthy();
  });

  it('repeated mistakes and the going-well / needs-work pair', () => {
    render(<><MistakesYouRepeat w={base()} /><GoingWellNeedsWork w={base()} /></>);
    expect(screen.getByText('Mistakes you repeat')).toBeTruthy();
    // A stored tag that is not one of the sixteen codes is shown as written, not as a blank row.
    expect(screen.getByText('Hanging pieces')).toBeTruthy();
    expect(screen.getByText(/A piece was left where it could be taken/)).toBeTruthy();
    expect(screen.getByText('Going well')).toBeTruthy();
    expect(screen.getByText('Needs work')).toBeTruthy();
    expect(screen.getByText(/Puzzle rating is up/)).toBeTruthy();
    expect(screen.getByText(/Game accuracy is down/)).toBeTruthy();
    expect(screen.getByText(/endgame is your weakest part/)).toBeTruthy();
    expect(screen.getByText(/opening is your strongest part/)).toBeTruthy();
  });
});
