// Profile: one simple page about YOU. Weekly and monthly trend, what you keep getting wrong, what is going well and what is not.
// Built only from what the app already measures (rating, puzzle rating, sparring accuracy, retention, lost-points themes, phase strength).
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { Card, Loading, Screen, Stat } from '../../components/common/ui';
import type { TrendPoint, WarRoomData } from '../../ui/services';
import { plainKpi, plainTheme } from '../../domain/themeNames';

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

const METRICS: { key: keyof WarRoomData['trends']; label: string; unit: string; digits: number; means: string }[] = [
  { key: 'lichessRating', label: 'Lichess rating', unit: '', digits: 0, means: 'Your rating on Lichess. Win rated games there to raise it.' },
  { key: 'puzzleRating', label: 'Puzzle rating', unit: '', digits: 0, means: 'How hard a puzzle you can solve. Harder puzzles raise it.' },
  { key: 'sparringAccuracy', label: 'Game accuracy', unit: '%', digits: 0, means: 'How close your moves are to the best move. Fewer blunders raise it.' },
  { key: 'retention', label: 'Remembering lessons', unit: '%', digits: 0, means: 'How much of what you reviewed you still get right. Review on time to keep it up.' },
];
const PHASE_NAME = { OPENING: 'the opening', MIDDLEGAME: 'the middlegame', ENDGAME: 'the endgame' } as const;
const fmt = (n: number, d: number) => n.toFixed(d);
const signed = (n: number, d: number) => `${n > 0 ? '+' : ''}${n.toFixed(d)}`;

function Spark({ points }: { points: TrendPoint[] }) {
  const pts = points.slice(-30);
  if (pts.length < 2) return null;
  const vals = pts.map((p) => p.value); const lo = Math.min(...vals); const hi = Math.max(...vals); const span = hi - lo || 1;
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${(i / (pts.length - 1)) * 100} ${28 - ((p.value - lo) / span) * 24}`).join(' ');
  return <svg viewBox="0 0 100 32" preserveAspectRatio="none" className="spark" role="img" aria-label="trend line"><path d={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>;
}

export function ProfileView({ w, rating }: { w: WarRoomData; rating: number | null }) {
  const puzzleRating = w.trends.puzzleRating.length ? Math.round(w.trends.puzzleRating[w.trends.puzzleRating.length - 1]!.value) : null;
  const rows = METRICS.map((m) => ({ m, pts: w.trends[m.key], week: trendChange(w.trends[m.key], 7), month: trendChange(w.trends[m.key], 30) })).filter((r) => r.pts.length > 0);
  const positives: string[] = []; const negatives: string[] = [];
  for (const r of rows) {
    const c = r.month ?? r.week; if (!c || Math.abs(c.delta) < 0.5) continue;
    (c.delta > 0 ? positives : negatives).push(`${r.m.label} ${c.delta > 0 ? 'is up' : 'is down'} ${fmt(Math.abs(c.delta), r.m.digits)}${r.m.unit === '%' ? ' points' : ''} ${r.month ? 'this month' : 'this week'}. Keep playing the same way.`);
  }
  const phases = w.phaseMatrix.map((p) => ({ phase: p.phase, v: [p.quiet, p.sharp].filter((x): x is number => x !== null) })).filter((p) => p.v.length).map((p) => ({ phase: p.phase, v: p.v.reduce((a, b) => a + b, 0) / p.v.length }));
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
  const top = w.pareto.slice(0, 5); const maxLost = Math.max(1, ...top.map((t) => t.pointsLost));
  if (top[0]) negatives.push(`Most points lost to ${plainTheme(top[0].theme).name.toLowerCase()}: ${top[0].count} times, ${top[0].pointsLost} points. That is the first thing to fix.`);
  // The readiness number names what is dragging it down, so 54 out of 100 is never just a number.
  const dragging = w.kpis.filter((k) => {
    if (k.current === null || k.target === null) return false;
    return k.better === 'HIGHER' ? k.current < k.target : k.current > k.target;
  }).slice(0, 3);
  const empty = rows.length === 0 && top.length === 0;
  return (
    <>
      <div className="stats stats-3">
        <Stat label="Your level" value={rating ?? '—'} hint="from the level check" />
        <Stat label="Readiness score" value={w.readiness === null ? '—' : Math.round(w.readiness)} hint="out of 100" />
        <Stat label="Puzzle rating" value={puzzleRating ?? '—'} hint={puzzleRating === null ? 'none yet' : 'puzzles you solve'} />
      </div>
      <p className="small muted profile-explain">{dragging.length
        ? `Readiness is built from ten measures of your training. These are pulling it down: ${dragging.map((k) => plainKpi(k.id, k.label).toLowerCase()).join(', ')}.`
        : 'Readiness is built from ten measures of your training. Nothing is pulling it down right now.'}</p>
      {puzzleRating === null && <p className="small muted profile-explain">No puzzle rating yet. Solve a few puzzles and this fills in.</p>}
      {empty && <Card><p>Play a few games and solve some puzzles. This page fills in as you train.</p></Card>}
      {rows.length > 0 && (
        <Card title="How you are improving">
          <p className="small muted">One line per measure of your play. Green means it moved your way this month.</p>
          <ul className="profile-trends">
            {rows.map((r) => (
              <li key={r.m.key}>
                <div className="pt-head"><strong>{r.m.label}</strong><span className="muted">{r.pts.length ? `${fmt(r.pts[r.pts.length - 1]!.value, r.m.digits)}${r.m.unit}` : ''}</span></div>
                <p className="small muted">{r.m.means}</p>
                <Spark points={r.pts} />
                <div className="pt-delta">
                  {r.month ? (
                    <span className={r.month.delta > 0 ? 'ok' : r.month.delta < 0 ? 'error' : 'muted'}>
                      {r.month.delta === 0 ? 'Level this month' : `${r.month.delta > 0 ? 'Up' : 'Down'} ${Math.abs(r.month.delta).toFixed(r.m.digits)}${r.m.unit} this month`}
                    </span>
                  ) : r.week ? (
                    <span className={r.week.delta > 0 ? 'ok' : r.week.delta < 0 ? 'error' : 'muted'}>
                      {r.week.delta === 0 ? 'Level this week' : `${r.week.delta > 0 ? 'Up' : 'Down'} ${Math.abs(r.week.delta).toFixed(r.m.digits)}${r.m.unit} this week`}
                    </span>
                  ) : <span className="muted">No change recorded yet. A few more sessions and this line fills in.</span>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {top.length > 0 && (
        <Card title="What keeps costing you points">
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
      )}
      {(positives.length > 0 || negatives.length > 0) && (
        <div className="profile-pn">
          <Card title="What is working">{positives.length ? <ul>{positives.map((p) => <li key={p} className="ok">✓ {p}</li>)}</ul> : <p className="muted small">Nothing to report yet. A few more games will fill this in.</p>}</Card>
          <Card title="What to fix next">{negatives.length ? <ul>{negatives.map((p) => <li key={p} className="error">• {p}</li>)}</ul> : <p className="muted small">Nothing is hurting you right now. Keep going.</p>}</Card>
        </div>
      )}
    </>
  );
}

export function ProfileScreen() {
  const s = useServices();
  const d = useAsync(async () => {
    const [w, cal] = await Promise.all([s.analytics.warRoom(90), s.training.calibration.status().catch(() => null)]);
    return { w, rating: cal ? cal.rating : null };
  }, []);
  return (
    <Screen title="Profile" subtitle="What is working, and what to fix next">
      <p className="small muted">This is how you are getting better. Green is good.</p>
      {d.loading && !d.data && <Loading />}
      {d.error && !d.data && <Card tone="warn"><p>Your profile could not load. Pull back to another tab and return.</p></Card>}
      {d.data && <ProfileView w={d.data.w} rating={d.data.rating} />}
    </Screen>
  );
}
