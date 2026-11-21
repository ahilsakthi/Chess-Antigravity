// Daily session (FR-PLAN-02), weekly plan (FR-PLAN-01), Tournament Countdown (FR-PLAN-03 / FR-TOUR-04).
import { useState } from 'react';
import { errorText, useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { Card, ErrorNote, Loading, Screen } from '../../components/common/ui';

const PHASE_TEXT = { BUILD: 'Building: normal training volume.', SHARPEN: 'Sharpening: more long games and opening prep.', TAPER: 'Tapering: less volume, keep sharp, rest well.', EVENT_WEEK: 'Event week: light review, openings, sleep.' };

export function PlanScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const today = useAsync(() => s.plans.today(), []);
  const week = useAsync(() => s.plans.week(), []);
  const tour = useAsync(() => s.plans.tournament(), []);
  const cal = useAsync(() => s.training.calibration.status(), []);
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <Screen title="Today" subtitle={today.data ? `Focus: ${today.data.focus}` : undefined}>
      {cal.data && !cal.data.calibratedRating && (
        <Card title="Start with calibration" tone="warn">
          <p>A short set of games and puzzles measures your level so every module starts at the right difficulty.</p>
          <button type="button" className="btn btn-primary" onClick={() => go('calibration')}>Calibrate now</button>
        </Card>
      )}
      <Card title="Today's session">
        {today.loading && <Loading />}
        <ErrorNote error={today.error} />
        {today.data?.restDay && <p>Rest day. Light review only.</p>}
        <ol className="steps">
          {today.data?.steps.map((st) => (
            <li key={st.kind} className={st.done ? 'done' : ''}>
              <button type="button" className="list-item" onClick={() => go(st.target)}>
                <span>{st.done ? '✓ ' : ''}<strong>{st.title}</strong></span><span className="small muted">{st.minutes} min</span>
              </button>
              {!st.done && <button type="button" className="btn btn-small" onClick={() => void s.plans.completeStep(st.kind).then(today.setData)}>Mark done</button>}
            </li>
          ))}
        </ol>
      </Card>
      <Card title="This week">
        {week.data && (
          <>
            <div className="week">
              {week.data.days.map((d) => (
                <div key={d.date} className={`day${d.done ? ' done' : ''}`}><strong>{d.label}</strong><span className="small">{d.focus}</span><span className="small muted">{d.minutes ? `${d.minutes}m` : 'rest'}</span></div>
              ))}
            </div>
            <p className="small muted">Weights: {Object.entries(week.data.weights).map(([k, v]) => `${k} ${v}%`).join(' · ')}</p>
          </>
        )}
      </Card>
      <Card title="Tournament countdown">
        {tour.data ? (
          <>
            <p><strong>{tour.data.name}</strong> — {tour.data.daysLeft} days to go ({tour.data.date})</p>
            <p className="small">{PHASE_TEXT[tour.data.phase]}</p>
          </>
        ) : <p className="small muted">Add your next event and the plan adjusts in the weeks before it.</p>}
        <form className="row" onSubmit={async (e) => {
          e.preventDefault();
          if (!name || !date) { setError('Enter the event name and date.'); return; }
          try { tour.setData(await s.plans.setTournament(name, date)); setError(null); } catch (err) { setError(errorText(err)); }
        }}>
          <label className="field">Event<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. State Open" /></label>
          <label className="field">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <button type="submit" className="btn">{tour.data ? 'Change' : 'Set'}</button>
        </form>
        <ErrorNote error={error} />
      </Card>
    </Screen>
  );
}
