// War Room (§6.3, FR-STAT-01..04): phase matrix, Root-Cause Pareto, opening vulnerability radar, clock-vs-complexity,
// stamina curve, trends, KPI status, Readiness Index and self-report export.
import { useState } from 'react';
import { errorText, saveFile, useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { BarChart, Gauge, LineChart, Matrix, RadarChart, ScatterChart } from '../../components/charts/Charts';
import { Card, ErrorNote, Loading, Screen, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';
import type { TrendPoint } from '../../ui/services';

const pts = (t: TrendPoint[]) => t.map((p) => ({ label: p.date.slice(5), value: p.value }));

export function WarRoomScreen() {
  const s = useServices();
  const [days, setDays] = useState<'30' | '90' | '365'>('90');
  const d = useAsync(() => s.analytics.warRoom(Number(days)), [days]);
  const [msg, setMsg] = useState<string | null>(null);
  const exportReport = async (fmt: 'md' | 'pdf') => {
    try { const r = await s.analytics.selfReport(fmt); saveFile(r.fileName, r.data, r.mime); setMsg(`Saved ${r.fileName}`); } catch (e) { setMsg(errorText(e)); }
  };
  return (
    <Screen title="War Room" subtitle="Your training numbers, reported honestly.">
      <Tabs<'30' | '90' | '365'> label="Time range" value={days} onChange={setDays} tabs={[{ id: '30', label: '30 days' }, { id: '90', label: '90 days' }, { id: '365', label: '1 year' }]} />
      {d.loading && <Loading />}
      <ErrorNote error={d.error} />
      {d.data && (
        <>
          {d.data.baselineDay !== null && d.data.baselineDay <= 30 && (
            <div className="banner" role="status">Baseline period: day {d.data.baselineDay} of 30. The app is measuring, not judging. Targets are proposed on day 30.</div>
          )}
          <Card>
            <Gauge value={d.data.readiness} label={<Term id="readiness" />} />
          </Card>
          <Card title="Targets (KPIs)">
            <table className="kpis">
              <thead><tr><th>Measure</th><th>Now</th><th>Target</th></tr></thead>
              <tbody>
                {d.data.kpis.map((k) => {
                  const met = k.current !== null && k.target !== null && (k.better === 'HIGHER' ? k.current >= k.target : k.current <= k.target);
                  return <tr key={k.id} className={k.target === null ? '' : met ? 'kpi-met' : 'kpi-miss'}><td>{k.label}</td><td>{k.current ?? '—'}{k.unit === '%' ? '%' : ` ${k.unit}`}</td><td>{k.target ?? 'day 30'}</td></tr>;
                })}
              </tbody>
            </table>
          </Card>
          <Matrix title="Accuracy by phase (quiet vs sharp positions)" cols={['Quiet', 'Sharp']}
            rows={d.data.phaseMatrix.map((r) => ({ label: r.phase.charAt(0) + r.phase.slice(1).toLowerCase(), values: [r.quiet, r.sharp] }))} />
          <BarChart title="Root-cause Pareto: points lost by mistake type" bars={d.data.pareto.map((p) => ({ label: p.theme, value: p.pointsLost }))} />
          <p className="small muted"><Term id="pareto" /> — fix the top bar first.</p>
          <RadarChart title="Opening vulnerability (eval at move 15, by opening)" axes={d.data.openingRadar.map((o) => ({ label: o.eco, value: o.evalAt15 }))} />
          <ScatterChart title="Clock vs complexity" xLabel="complexity" yLabel="seconds used"
            points={d.data.clockVsComplexity.map((p) => ({ x: p.complexity, y: p.seconds, tone: p.flag === 'IMPULSIVE_BLITZ' ? 'bad' : p.flag === 'TIME_SINKHOLE' ? 'warn' : 'ok' }))} />
          <p className="small muted">Red: moved too fast in a sharp position. Amber: spent too long on a simple one.</p>
          <LineChart title="Stamina: accuracy by move number" points={d.data.stamina.map((x) => ({ label: x.moveBucket, value: x.accuracy }))} unit="%" />
          <LineChart title="Opening retention" points={pts(d.data.trends.retention)} unit="%" />
          <LineChart title="Puzzle rating" points={pts(d.data.trends.puzzleRating)} />
          <LineChart title="Sparring accuracy" points={pts(d.data.trends.sparringAccuracy)} unit="%" />
          <LineChart title="Lichess rating (reported, not promised)" points={pts(d.data.trends.lichessRating)} />
          <Card title="Export self-report">
            <p className="small">A file you can keep or share yourself. Nothing is sent anywhere.</p>
            <div className="row">
              <button type="button" className="btn" onClick={() => void exportReport('md')}>Export Markdown</button>
              <button type="button" className="btn" onClick={() => void exportReport('pdf')}>Export PDF</button>
            </div>
            {msg && <p className="small" role="status">{msg}</p>}
          </Card>
        </>
      )}
    </Screen>
  );
}
