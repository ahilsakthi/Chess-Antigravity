// Progress: where you stand (rating, puzzles, readiness), then what keeps costing points, how you are trending, what is
// going well and what needs work, then game history, detailed stats, schedule and level check.
// Settings sit behind the small gear icon; About & licences are reached from Settings.
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { Loading, RowLink, Screen, SettingsButton, Stat } from '../../components/common/ui';
import { Day30Card } from '../WarRoom/WarRoomScreen';
import { GoingWellNeedsWork, HowYouAreTrending, MistakesYouRepeat, ReadinessExplainer } from './profileBlocks';

export function ProgressScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const d = useAsync(async () => {
    const [cal, puzzle, stats] = await Promise.all([s.training.calibration.status(), s.training.tactics.rating().catch(() => null), s.analytics.warRoom(90).catch(() => null)]);
    return { cal, puzzle, stats };
  }, []);
  const gear = <SettingsButton />;
  return (
    <Screen title="Progress" actions={gear}>
      {d.loading && !d.data && <Loading />}
      {d.data && (
        <>
          <div className="stats stats-3">
            <Stat label="Rating" value={d.data.cal.rating} {...(d.data.cal.provisional ? { hint: 'not settled yet' } : {})} />
            <Stat label="Puzzles" value={d.data.puzzle ?? '—'} />
            <Stat label="Ready for a game" value={d.data.stats ? d.data.stats.readiness === null ? '—' : Math.round(d.data.stats.readiness) : '—'} hint="out of 100" />
          </div>
          {d.data.stats && <ReadinessExplainer w={d.data.stats} />}
          {d.data.stats && <Day30Card kpis={d.data.stats.kpis} onDecided={d.reload} />}
          {d.data.stats && <MistakesYouRepeat w={d.data.stats} />}
          {d.data.stats && <HowYouAreTrending w={d.data.stats} />}
          {d.data.stats && <GoingWellNeedsWork w={d.data.stats} />}
        </>
      )}
      <div className="row-list">
        <RowLink title="Game history" note="Review games and import your own" onClick={() => go('review')} />
        <RowLink title="Detailed stats" onClick={() => go('warroom')} />
        <RowLink title="Schedule" note="Today’s steps, week and tournament" onClick={() => go('plan')} />
        <RowLink title="Level check" note="Optional, about 15 minutes" onClick={() => go('calibration')} />
      </div>
    </Screen>
  );
}
