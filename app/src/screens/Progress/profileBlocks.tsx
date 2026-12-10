// The blocks that used to sit on Profile, now on Progress: what keeps costing points, how you are trending, what is
// going well and what needs work. Built only from what the app already measures (s.analytics.warRoom).
import type { TrendPoint, WarRoomData } from '../../ui/services';
import { Card } from '../../components/common/ui';
import { plainKpi, plainTheme } from '../../domain/themeNames';
import { trendChange } from '../../domain/trends';

const fmt = (n: number, d: number) => n.toFixed(d);

const METRICS: { key: keyof WarRoomData['trends']; label: string; unit: string; digits: number; means: string }[] = [
  { key: 'lichessRating', label: 'Lichess rating', unit: '', digits: 0, means: 'Your rating on Lichess. Win rated games there to raise it.' },
  { key: 'puzzleRating', label: 'Puzzle rating', unit: '', digits: 0, means: 'The difficulty of the puzzles you solve. Harder puzzles raise it.' },
  { key: 'sparringAccuracy', label: 'Game accuracy', unit: '%', digits: 0, means: 'How close your moves are to the best move. Fewer blunders raise it.' },
  { key: 'retention', label: 'Remembering lessons', unit: '%', digits: 0, means: 'How much of what you reviewed you still get right. Review on time to keep it up.' },
];

function Spark({ points }: { points: TrendPoint[] }) {
  const pts = points.slice(-30);
  if (pts.length < 2) return null;
  const vals = pts.map((p) => p.value); const lo = Math.min(...vals); const hi = Math.max(...vals); const span = hi - lo || 1;
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${(i / (pts.length - 1)) * 100} ${28 - ((p.value - lo) / span) * 24}`).join(' ');
  return <svg viewBox="0 0 100 32" preserveAspectRatio="none" className="spark" role="img" aria-label="trend line"><path d={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>;
}

const tone = (delta: number) => (delta > 0 ? 'ok' : delta < 0 ? 'error' : 'muted');
const changeLine = (c: { delta: number }, digits: number, unit: string, window: 'week' | 'month') =>
  c.delta === 0 ? `Level this ${window}` : `${c.delta > 0 ? 'Up' : 'Down'} ${Math.abs(c.delta).toFixed(digits)}${unit} this ${window}`;

/** Explains the readiness number that sits directly above it, and the puzzle rating when there is none yet. */
export function ReadinessExplainer({ w }: { w: WarRoomData }) {
  const puzzleRating = w.trends.puzzleRating.length ? w.trends.puzzleRating[w.trends.puzzleRating.length - 1]!.value : null;
  const dragging = w.kpis.filter((k) => {
    if (k.current === null || k.target === null) return false;
    return k.better === 'HIGHER' ? k.current < k.target : k.current > k.target;
  }).slice(0, 3);
  return (
    <>
      <p className="small muted profile-explain">{dragging.length
        ? `Readiness is built from ten measures of your training. These are pulling it down: ${dragging.map((k) => plainKpi(k.id, k.label).toLowerCase()).join(', ')}.`
        : 'Readiness is built from ten measures of your training. Nothing is pulling it down right now.'}</p>
      {puzzleRating === null && <p className="small muted profile-explain">No puzzle rating yet. Solve a few puzzles and this fills in.</p>}
    </>
  );
}

/** Each row is a mistake theme that came back, worst first. */
export function MistakesYouRepeat({ w }: { w: WarRoomData }) {
  const top = w.pareto.slice(0, 5); const maxLost = Math.max(1, ...top.map((t) => t.pointsLost));
  if (top.length === 0) return null;
  return (
    <Card title="Mistakes you repeat">
      <p className="small muted">Each row is a mistake that came back. Fix the top one first, it costs the most.</p>
      <ul className="profile-bars">
        {top.map((t) => { const p = plainTheme(t.theme); return (
          <li key={t.theme}>
            <div className="pb-head"><span>{p.name}</span><span className="muted small">{t.count === 1 ? 'once' : `${t.count} times`}</span></div>
            {p.watch && <p className="small muted">{p.watch}</p>}
            <div className="pb-track"><div className="pb-fill" style={{ width: `${Math.max(6, (t.pointsLost / maxLost) * 100)}%` }} /></div>
          </li>
        ); })}
      </ul>
    </Card>
  );
}

/**
 * A real week-on-week and month-on-month change for every measure, or no block at all. A measure without a month of
 * history behind it has nothing honest to show, so it is left out; with none left, one sentence says what fills it.
 */
export function HowYouAreTrending({ w, now = Date.now() }: { w: WarRoomData; now?: number }) {
  const rows = METRICS.map((m) => {
    const pts = w.trends[m.key].filter((p) => Number.isFinite(p.value) && !Number.isNaN(Date.parse(p.date)));
    // Both windows must really exist in the data: the oldest point has to reach back a week and a month. Without that
    // check a two-day-old series would report a "month" change measured from its first point, which is not a month.
    const oldest = pts.length ? Math.min(...pts.map((p) => Date.parse(p.date))) : null;
    const hasWeek = oldest !== null && oldest <= now - 7 * 86_400_000;
    const hasMonth = oldest !== null && oldest <= now - 30 * 86_400_000;
    return { m, pts, hasWeek, hasMonth, week: trendChange(pts, 7, now), month: trendChange(pts, 30, now) };
  }).filter((r) => r.pts.length > 0 && r.hasWeek && r.hasMonth && r.week !== null && r.month !== null);
  if (rows.length === 0) {
    return <p className="small muted profile-explain">This is where your week-on-week and month-on-month changes appear. They need a month of games behind them first.</p>;
  }
  return (
    <Card title="How you are trending">
      <p className="small muted">One line per measure of your play, with the change this week and this month.</p>
      <ul className="profile-trends">
        {rows.map((r) => (
          <li key={r.m.key}>
            <div className="pt-head"><strong>{r.m.label}</strong><span className="muted">{`${fmt(r.pts[r.pts.length - 1]!.value, r.m.digits)}${r.m.unit}`}</span></div>
            <p className="small muted">{r.m.means}</p>
            <Spark points={r.pts} />
            <div className="pt-delta">
              <span className={tone(r.month!.delta)}>{changeLine(r.month!, r.m.digits, r.m.unit, 'month')}</span>
              <span className={tone(r.week!.delta)}>{changeLine(r.week!, r.m.digits, r.m.unit, 'week')}</span>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** What is going well and what needs work, side by side. Every line comes from a measure above. */
export function GoingWellNeedsWork({ w }: { w: WarRoomData }) {
  const rows = METRICS.map((m) => ({ m, pts: w.trends[m.key], week: trendChange(w.trends[m.key], 7), month: trendChange(w.trends[m.key], 30) })).filter((r) => r.pts.length > 0);
  const positives: string[] = []; const negatives: string[] = [];
  for (const r of rows) {
    const c = r.month ?? r.week; if (!c || Math.abs(c.delta) < 0.5) continue;
    (c.delta > 0 ? positives : negatives).push(`${r.m.label} ${c.delta > 0 ? 'is up' : 'is down'} ${fmt(Math.abs(c.delta), r.m.digits)}${r.m.unit === '%' ? ' points' : ''} ${r.month ? 'this month' : 'this week'}.`);
  }
  const phases = w.phaseMatrix.map((p) => ({ phase: p.phase, v: [p.quiet, p.sharp].filter((x): x is number => x !== null) })).filter((p) => p.v.length).map((p) => ({ phase: p.phase, v: p.v.reduce((a, b) => a + b, 0) / p.v.length }));
  const PHASE_NAME = { OPENING: 'the opening', MIDDLEGAME: 'the middlegame', ENDGAME: 'the endgame' } as const;
  if (phases.length >= 2) {
    const best = phases.reduce((a, b) => (b.v > a.v ? b : a)); const worst = phases.reduce((a, b) => (b.v < a.v ? b : a));
    positives.push(`${PHASE_NAME[best.phase].charAt(0).toUpperCase()}${PHASE_NAME[best.phase].slice(1)} is your strongest part. Keep steering games there.`);
    negatives.push(`${PHASE_NAME[worst.phase].charAt(0).toUpperCase()}${PHASE_NAME[worst.phase].slice(1)} is your weakest part. Make it your next lesson.`);
  }
  // Every KPI line says what you average and what the target is. No line ever ends with "target reached".
  for (const k of w.kpis) {
    if (k.current === null || k.target === null) continue;
    const hit = k.better === 'HIGHER' ? k.current >= k.target : k.current <= k.target;
    const line = `${plainKpi(k.id, k.label)}: you average ${k.current}, your target is ${k.target}.`;
    (hit ? positives : negatives).push(hit ? `${line} Hold it there.` : line);
  }
  const top = w.pareto.slice(0, 5);
  if (top[0]) negatives.push(`Most points lost to ${plainTheme(top[0].theme).name.toLowerCase()}: ${top[0].count} times, ${top[0].pointsLost} points. That is the first thing to fix.`);
  if (positives.length === 0 && negatives.length === 0) return null;
  return (
    <div className="profile-pn">
      <Card title="Going well">{positives.length ? <ul>{positives.map((p) => <li key={p} className="ok">✓ {p}</li>)}</ul> : <p className="muted small">Nothing to report yet. A few more games will fill this in.</p>}</Card>
      <Card title="Needs work">{negatives.length ? <ul>{negatives.map((p) => <li key={p} className="error">• {p}</li>)}</ul> : <p className="muted small">Nothing is hurting you right now. Keep going.</p>}</Card>
    </div>
  );
}
