// Profile: one simple page about YOU. Weekly and monthly trend, what you keep getting wrong, what is going well and what is not.
// Built only from what the app already measures (rating, puzzle rating, sparring accuracy, retention, lost-points themes, phase strength).
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { Card, Loading, Screen, Stat } from '../../components/common/ui';
import type { TrendPoint, WarRoomData } from '../../ui/services';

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

const METRICS: { key: keyof WarRoomData['trends']; label: string; unit: string; digits: number }[] = [
  { key: 'lichessRating', label: 'Game rating', unit: '', digits: 0 },
  { key: 'puzzleRating', label: 'Puzzle rating', unit: '', digits: 0 },
  { key: 'sparringAccuracy', label: 'Game accuracy', unit: '%', digits: 0 },
  { key: 'retention', label: 'Remembering lessons', unit: '%', digits: 0 },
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
  const rows = METRICS.map((m) => ({ m, pts: w.trends[m.key], week: trendChange(w.trends[m.key], 7), month: trendChange(w.trends[m.key], 30) })).filter((r) => r.pts.length > 0);
  const positives: string[] = []; const negatives: string[] = [];
  for (const r of rows) {
    const c = r.month ?? r.week; if (!c || Math.abs(c.delta) < 0.5) continue;
    (c.delta > 0 ? positives : negatives).push(`${r.m.label} ${c.delta > 0 ? 'is up' : 'is down'} ${fmt(Math.abs(c.delta), r.m.digits)}${r.m.unit} ${r.month ? 'this month' : 'this week'}`);
  }
  const phases = w.phaseMatrix.map((p) => ({ phase: p.phase, v: [p.quiet, p.sharp].filter((x): x is number => x !== null) })).filter((p) => p.v.length).map((p) => ({ phase: p.phase, v: p.v.reduce((a, b) => a + b, 0) / p.v.length }));
  if (phases.length >= 2) {
    const best = phases.reduce((a, b) => (b.v > a.v ? b : a)); const worst = phases.reduce((a, b) => (b.v < a.v ? b : a));
    positives.push(`Your strongest part of the game is ${PHASE_NAME[best.phase]}`); negatives.push(`Your weakest part of the game is ${PHASE_NAME[worst.phase]}`);
  }
  for (const k of w.kpis) if (k.current !== null && k.target !== null && (k.better === 'HIGHER' ? k.current >= k.target : k.current <= k.target)) positives.push(`${k.label}: target reached`);
  const top = w.pareto.slice(0, 5); const maxLost = Math.max(1, ...top.map((t) => t.pointsLost));
  if (top[0]) negatives.push(`Most points lost to: ${top[0].theme}`);
  const empty = rows.length === 0 && top.length === 0;
  return (
    <>
      <div className="stats stats-3">
        <Stat label="Rating" value={rating ?? '—'} />
        <Stat label="Ready for a game" value={w.readiness === null ? '—' : Math.round(w.readiness)} hint="out of 100" />
        <Stat label="Puzzles" value={w.trends.puzzleRating.length ? Math.round(w.trends.puzzleRating[w.trends.puzzleRating.length - 1]!.value) : '—'} />
      </div>
      {empty && <Card><p>Play a few games and solve some puzzles. This page fills in as you train.</p></Card>}
      {rows.length > 0 && (
        <Card title="How you are trending">
          <ul className="profile-trends">
            {rows.map((r) => (
              <li key={r.m.key}>
                <div className="pt-head"><strong>{r.m.label}</strong><span className="muted">{r.pts.length ? `${fmt(r.pts[r.pts.length - 1]!.value, r.m.digits)}${r.m.unit}` : ''}</span></div>
                <Spark points={r.pts} />
                <div className="pt-delta">
                  {([['This week', r.week], ['This month', r.month]] as const).map(([label, c]) => (
                    <span key={label} className={c ? (c.delta > 0 ? 'ok' : c.delta < 0 ? 'error' : 'muted') : 'muted'}>{label}: {c ? `${c.delta > 0 ? '▲' : c.delta < 0 ? '▼' : '•'} ${signed(c.delta, r.m.digits)}${r.m.unit}` : 'not enough data yet'}</span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {top.length > 0 && (
        <Card title="Mistakes you repeat">
          <ul className="profile-bars">
            {top.map((t) => (
              <li key={t.theme}><div className="pb-head"><span>{t.theme}</span><span className="muted small">{t.count}x</span></div><div className="pb-track"><div className="pb-fill" style={{ width: `${Math.max(6, (t.pointsLost / maxLost) * 100)}%` }} /></div></li>
            ))}
          </ul>
        </Card>
      )}
      {(positives.length > 0 || negatives.length > 0) && (
        <div className="profile-pn">
          <Card title="Going well">{positives.length ? <ul>{positives.map((p) => <li key={p} className="ok">✓ {p}</li>)}</ul> : <p className="muted small">Nothing yet. Keep training.</p>}</Card>
          <Card title="Needs work">{negatives.length ? <ul>{negatives.map((p) => <li key={p} className="error">• {p}</li>)}</ul> : <p className="muted small">Nothing stands out. Nice.</p>}</Card>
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
    <Screen title="Profile" subtitle="How you are doing">
      <p className="small muted">This is how you are getting better. Green is good.</p>
      {d.loading && !d.data && <Loading />}
      {d.error && !d.data && <Card tone="warn"><p>Your profile could not load. Pull back to another tab and return.</p></Card>}
      {d.data && <ProfileView w={d.data.w} rating={d.data.rating} />}
    </Screen>
  );
}
