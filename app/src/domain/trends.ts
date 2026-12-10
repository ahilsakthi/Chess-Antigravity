// Trend maths for Progress: a series of points becomes "the change since N days ago".
import type { TrendPoint } from '../ui/services';

const DAY = 86_400_000;

/** Latest value, and the change since `days` ago (value at or before the cut-off; the first point if the series is younger). */
export function trendChange(points: TrendPoint[], days: number, now = Date.now()): { latest: number; delta: number } | null {
  const pts = points.filter((p) => Number.isFinite(p.value) && !Number.isNaN(Date.parse(p.date))).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  if (pts.length < 2) return null;
  const latest = pts[pts.length - 1]!;
  const cut = now - days * DAY;
  const before = [...pts].reverse().find((p) => Date.parse(p.date) <= cut) ?? pts[0]!;
  if (before === latest) return null;
  return { latest: latest.value, delta: latest.value - before.value };
}
