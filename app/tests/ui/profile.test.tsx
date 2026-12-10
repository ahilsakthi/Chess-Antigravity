import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProfileView, trendChange } from '../../src/screens/Profile/ProfileScreen';
import type { WarRoomData } from '../../src/ui/services';

const NOW = Date.parse('2026-12-09T00:00:00Z');
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

describe('Profile', () => {
  it('trendChange compares the latest value with the value a week / month ago', () => {
    const pts = [{ date: day(40), value: 1400 }, { date: day(20), value: 1450 }, { date: day(8), value: 1480 }, { date: day(0), value: 1500 }];
    expect(trendChange(pts, 7, NOW)).toEqual({ latest: 1500, delta: 20 });
    expect(trendChange(pts, 30, NOW)).toEqual({ latest: 1500, delta: 100 });
    expect(trendChange(pts.slice(0, 1), 7, NOW)).toBeNull();
  });

  it('shows trends, repeated mistakes, positives and negatives', () => {
    const w = {
      days: 90, baselineDay: null, openingRadar: [], clockVsComplexity: [], stamina: [], kpis: [], readiness: 61,
      phaseMatrix: [{ phase: 'OPENING', quiet: 80, sharp: 70 }, { phase: 'ENDGAME', quiet: 40, sharp: 30 }],
      pareto: [{ theme: 'hanging pieces', pointsLost: 120, count: 9 }, { theme: 'missed forks', pointsLost: 40, count: 3 }],
      trends: { retention: [], puzzleRating: [{ date: day(35), value: 1500 }, { date: day(0), value: 1560 }], sparringAccuracy: [{ date: day(35), value: 70 }, { date: day(0), value: 62 }], lichessRating: [] },
    } as unknown as WarRoomData;
    render(<ProfileView w={w} rating={1608} />);
    expect(screen.getByText('What keeps costing you points')).toBeTruthy();
    // A stored tag that is not one of the sixteen codes is shown as written, not as a blank row.
    expect(screen.getByText('Hanging pieces')).toBeTruthy();
    expect(screen.getByText(/A piece was left where it could be taken/)).toBeTruthy();
    expect(screen.getByText(/Puzzle rating is up/)).toBeTruthy();
    expect(screen.getByText(/Game accuracy is down/)).toBeTruthy();
    expect(screen.getByText(/endgame is your weakest part/)).toBeTruthy();
    expect(screen.getByText(/opening is your strongest part/)).toBeTruthy();
  });
});
