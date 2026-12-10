// Today: one big button that picks what to practise (domain/todaySession.ts) and at most three quiet status lines.
import { pickTodaySession } from '../../domain/todaySession';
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
  const pick = pickTodaySession({ restDay: plan.restDay, steps: plan.steps, journalDue, openingsDue });
  const done = plan.steps.filter((x) => x.done).length;
  const started = done > 0 && pick.phase === 'PLAN';

  const label = pick.phase === 'PLAN' ? (started ? "Continue today's training" : "Start today's training")
    : pick.phase === 'REST' ? 'Light practice' : 'Practise more';
  // The button only opens the work. A step is ticked by the screen that does it, once the work is finished (PM-08,
  // ui/useStepCompletion.ts); tapping and walking away leaves the plan untouched.
  const go_ = () => go(pick.route, { ...(pick.tab ? { tab: pick.tab } : {}), from: 'today', ...(pick.stepKind ? { step: pick.stepKind } : {}) });

  const lines: string[] = [];
  if (!plan.restDay && plan.steps.length > 0) lines.push(done >= plan.steps.length ? 'Today’s training is done' : `${done} of ${plan.steps.length} done today`);
  if (plan.restDay) lines.push('Rest day');
  const due = journalDue + openingsDue;
  if (due > 0) lines.push(`${due} ${due === 1 ? 'review' : 'reviews'} to do`);
  if (tour) lines.push(`${tour.name} in ${tour.daysLeft} ${tour.daysLeft === 1 ? 'day' : 'days'}`);
  // At most three quiet lines, but the provisional marker is never the one that gets cut.
  const shown = cal.provisional ? [...lines.slice(0, 2), `Rating ${cal.rating} (not final yet)`] : lines.slice(0, 3);

  return (
    <Screen title="Today">
      <div className="hero">
        <button type="button" className="btn btn-primary btn-hero" onClick={go_}>{label}</button>
        <p className="hero-note muted">{`Next: ${pick.title}`}</p>
      </div>
      <PuzzlePackBanner />
      {shown.length > 0 && <ul className="quiet-lines" aria-label="Status">{shown.map((l) => <li key={l}>{l}</li>)}</ul>}
      {!cal.levelCheckDone && !cal.levelCheckSkipped && (
        <p className="quiet-offer muted small">
          New here? A 15-minute check finds your level.{' '}
          <button type="button" className="link-btn" onClick={() => go('calibration', { from: 'today' })}>Start check</button>{' · '}
          <button type="button" className="link-btn" onClick={() => void s.training.calibration.skip().then(d.reload)}>Not now</button>
        </p>
      )}
    </Screen>
  );
}
