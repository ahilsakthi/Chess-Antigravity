// Today: one big button that picks what to practise (domain/todaySession.ts) and at most three quiet status lines.
import { useState } from 'react';
import { pickTodaySession } from '../../domain/todaySession';
import { errorText, useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { ErrorNote, Loading, Screen } from '../../components/common/ui';
import { PuzzlePackBanner } from '../../components/common/PuzzlePackBanner';

export function TodayScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const [error, setError] = useState<string | null>(null);
  const d = useAsync(async () => {
    const [cal, plan, journal, srs, tour] = await Promise.all([
      s.training.calibration.status(), s.plans.today(), s.training.journal.due(),
      s.training.srs.buildSession().catch(() => ({ cards: [] as unknown[] })), s.plans.tournament().catch(() => null),
    ]);
    return { calibrated: !!cal.calibratedRating, plan, journalDue: journal.length, openingsDue: srs.cards.length, tour };
  }, []);

  if (d.loading && !d.data) return <Screen title="Today"><Loading /></Screen>;
  if (!d.data) return <Screen title="Today"><ErrorNote error={d.error} /></Screen>;
  const { calibrated, plan, journalDue, openingsDue, tour } = d.data;
  const pick = pickTodaySession({ calibrated, restDay: plan.restDay, steps: plan.steps, journalDue, openingsDue });
  const done = plan.steps.filter((x) => x.done).length;
  const started = done > 0 && pick.phase === 'PLAN';

  const label = pick.phase === 'CALIBRATE' ? 'Check your level'
    : pick.phase === 'PLAN' ? (started ? "Continue today's training" : "Start today's training")
    : pick.phase === 'REST' ? 'Light practice' : 'Practise more';
  const go_ = async () => {
    setError(null);
    try { if (pick.stepKind) await s.plans.completeStep(pick.stepKind); } catch (e) { setError(errorText(e)); return; }
    go(pick.route, { ...(pick.tab ? { tab: pick.tab } : {}), from: 'today' });
  };

  const lines: string[] = [];
  if (calibrated && !plan.restDay && plan.steps.length > 0) lines.push(done >= plan.steps.length ? 'Today’s training is done' : `${done} of ${plan.steps.length} steps done today`);
  if (calibrated && plan.restDay) lines.push('Rest day');
  const due = journalDue + openingsDue;
  if (due > 0) lines.push(`${due} ${due === 1 ? 'review' : 'reviews'} waiting`);
  if (tour) lines.push(`${tour.name} in ${tour.daysLeft} ${tour.daysLeft === 1 ? 'day' : 'days'}`);

  return (
    <Screen title="Today">
      <div className="hero">
        <button type="button" className="btn btn-primary btn-hero" onClick={() => void go_()}>{label}</button>
        <p className="hero-note muted">{pick.phase === 'CALIBRATE' ? 'Measures your starting level' : `Next: ${pick.title}`}</p>
      </div>
      <PuzzlePackBanner />
      <ErrorNote error={error} />
      {lines.length > 0 && <ul className="quiet-lines" aria-label="Status">{lines.slice(0, 3).map((l) => <li key={l}>{l}</li>)}</ul>}
    </Screen>
  );
}
