// Today: one big button that picks what to practise (domain/todaySession.ts) and at most three quiet status lines.
import { STEP_TAB } from '../../domain/todaySession';
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { ErrorNote, Loading, Screen } from '../../components/common/ui';
import { PuzzlePackBanner } from '../../components/common/PuzzlePackBanner';

export function TodayScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const d = useAsync(async () => {
    const [cal, plan, journal, srs, tour] = await Promise.all([
      s.training.calibration.status(), s.plans.today(), s.training.journal.due(),
      s.training.srs.buildSession().catch(() => ({ cards: [] as unknown[] })), s.plans.tournament().catch(() => null),
    ]);
    return { cal, plan, journalDue: journal.length, openingsDue: srs.cards.length, tour };
  }, []);

  if (d.loading && !d.data) return <Screen title="Today"><Loading /></Screen>;
  if (!d.data) return <Screen title="Today"><ErrorNote error={d.error} /></Screen>;
  const { cal, plan, journalDue, openingsDue, tour } = d.data;

  // The four steps are the guided path, so they are the screen: each one says how long it takes and starts itself.
  const stepGo = (st: (typeof plan.steps)[number]) => go(st.target, {
    ...(STEP_TAB[st.kind] ? { tab: STEP_TAB[st.kind]! } : {}), from: 'today', step: st.kind,
  });
  const nextKind = plan.steps.find((x) => !x.done)?.kind;

  const lines: string[] = [];
  if (plan.restDay) lines.push('Rest day. Take it easy, or practise a little.');
  const due = journalDue + openingsDue;
  if (due > 0) lines.push(`${due === 1 ? 'One thing is' : `${due} things are`} waiting for you.`);
  if (tour) lines.push(`${tour.name} in ${tour.daysLeft} ${tour.daysLeft === 1 ? 'day' : 'days'}`);
  const shown = cal.provisional ? [...lines.slice(0, 2), `Your rating is ${cal.rating}. It is not settled yet.`] : lines.slice(0, 3);

  return (
    <Screen title="Today">
      <PuzzlePackBanner />
      {!cal.levelCheckDone && !cal.levelCheckSkipped && (
        <div className="first-step" role="region" aria-label="First step">
          <strong className="first-step-title">Find your level first</strong>
          <p className="first-step-why">A 15-minute check finds your level, so the drills are not too easy or too hard.</p>
          <button type="button" className="btn btn-primary first-step-start" onClick={() => go('calibration', { from: 'today' })}>Start the check</button>
          <button type="button" className="btn first-step-later" onClick={() => void s.training.calibration.skip().then(d.reload)}>Not now</button>
        </div>
      )}
      {plan.steps.length > 0 && (
        <>
          <p className="muted small">Do these in order. You can stop after any step.</p>
          <ul className="step-list" aria-label="Today's steps">
            {plan.steps.map((st) => (
              <li key={st.kind} className={st.done ? 'step done' : 'step'}>
                <div className="step-text">
                  <strong>{st.title}</strong>
                  <span className="small muted">{st.minutes} min{st.done ? ' · done' : st.kind === nextKind ? ' · next' : ''}</span>
                </div>
                {st.done
                  ? <span className="step-done" aria-label={`${st.title} done`}>✓</span>
                  : <button type="button" className="btn btn-small" onClick={() => stepGo(st)}>Start</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {plan.restDay && (
        <button type="button" className="btn btn-primary" onClick={() => go('tactics', { tab: 'ladder', from: 'today' })}>Practise a little</button>
      )}
      {shown.length > 0 && <ul className="quiet-lines" aria-label="Status">{shown.map((l) => <li key={l}>{l}</li>)}</ul>}
    </Screen>
  );
}
