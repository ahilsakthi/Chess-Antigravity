// War Room (§6.3, FR-STAT-01..04): phase matrix, Root-Cause Pareto, opening vulnerability radar, clock-vs-complexity,
// stamina curve, trends, KPI status, Readiness Index and self-report export.
import { useState } from 'react';
import { errorText, exportNotice, useAsync, type ExportNotice } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { BarChart, Gauge, LineChart, Matrix, RadarChart, ScatterChart } from '../../components/charts/Charts';
import { Card, ErrorNote, Loading, Screen, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';
import type { Day30Pending, KpiStatus, TrendPoint } from '../../ui/services';

const pts = (t: TrendPoint[]) => t.map((p) => ({ label: p.date.slice(5), value: p.value }));

export function WarRoomScreen() {
  const s = useServices();
  const [days, setDays] = useState<'30' | '90' | '365'>('90');
  const d = useAsync(() => s.analytics.warRoom(Number(days)), [days]);
  const [msg, setMsg] = useState<ExportNotice | null>(null);
  const exportReport = async (fmt: 'md' | 'pdf') => {
    try { const r = await s.files.exportSelfReport(fmt); setMsg(exportNotice(r, `Saved ${r.fileName}`)); } catch (e) { setMsg({ tone: 'error', text: errorText(e) }); }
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
          <Day30Card kpis={d.data.kpis} onDecided={d.reload} />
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
            {msg && <p className={`small ${msg.tone === 'ok' ? 'ok' : msg.tone === 'error' ? 'error' : 'muted'}`} role="status">{msg.text}</p>}
          </Card>
        </>
      )}
    </Screen>
  );
}

const RULE_TEXT: Record<string, string> = {
  FIXED_SPEC_TARGET: 'a fixed target from the training plan',
  NO_BASELINE_SPEC_DEFAULT: 'no measurements yet, so the plan default',
};

/**
 * Day-30 KPI recalibration (H-11, D-06): after the 30-day baseline the app PROPOSES targets; nothing changes until the
 * player decides. One decision is recorded: accept the ticked targets, or decline them all. It is never asked again.
 */
function Day30Card({ kpis, onDecided }: { kpis: KpiStatus[]; onDecided(): void }) {
  const s = useServices();
  const pending = useAsync<Day30Pending | null>(() => s.analytics.day30Proposals(), []);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const label = (id: string) => kpis.find((k) => k.id === id)?.label ?? id;
  if (done) return <Card title="Day-30 targets" tone="ok"><p role="status">{done}</p></Card>;
  const p = pending.data;
  if (!p || p.proposals.length === 0) return <ErrorNote error={pending.error} />;
  const on = (id: string) => chosen[id] ?? true;
  const decide = async (acceptedIds: string[]) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await s.analytics.acceptDay30({ acceptedIds });
      setDone(acceptedIds.length ? `Saved ${acceptedIds.length} new target${acceptedIds.length === 1 ? '' : 's'}. Your 30-day baseline is now your starting point.` : 'Declined: your current targets stay as they are.');
      onDecided();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Card title="Day-30 targets: your decision">
      <p className="small">Your 30-day baseline is complete (day {p.day}). These targets are proposals from your own numbers. Nothing changes until you choose.</p>
      <ul className="plain">
        {p.proposals.map((x) => (
          <li key={x.kpiId}>
            <label className="toggle">
              <input type="checkbox" checked={on(x.kpiId)} onChange={(e) => setChosen({ ...chosen, [x.kpiId]: e.target.checked })} aria-label={`Accept target for ${label(x.kpiId)}`} />
              <span><strong>{label(x.kpiId)}</strong>: {x.baseline ?? 'no data'} → <strong>{x.proposedTarget}</strong> <span className="small muted">({RULE_TEXT[x.rule] ?? x.rule})</span></span>
            </label>
          </li>
        ))}
      </ul>
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void decide(p.proposals.filter((x) => on(x.kpiId)).map((x) => x.kpiId))}>Accept selected targets</button>
        <button type="button" className="btn" disabled={busy} onClick={() => void decide([])}>Decline all</button>
      </div>
      <ErrorNote error={error} />
    </Card>
  );
}
