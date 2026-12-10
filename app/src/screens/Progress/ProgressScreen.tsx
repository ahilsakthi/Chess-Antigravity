// Progress: where you stand (rating, puzzles, readiness), the way into game history, detailed stats, schedule and level
// check, then how you are improving, what keeps costing you points, and what is working or needs work. The Profile tab is
// gone: everything it held lives here now. Settings sit behind the small gear icon.
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { Loading, RowLink, Screen, SettingsButton, Stat } from '../../components/common/ui';
import { Day30Card } from '../WarRoom/WarRoomScreen';
import { PersonalBlocks } from './personalBlocks';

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
          {d.data.stats && <Day30Card kpis={d.data.stats.kpis} onDecided={d.reload} />}
        </>
      )}
      <div className="row-list">
        <RowLink title="Game history" note="Review games and import your own" onClick={() => go('review')} />
        <RowLink title="Detailed stats" onClick={() => go('warroom')} />
        <RowLink title="Schedule" note="Today’s steps, week and tournament" onClick={() => go('plan')} />
        <RowLink title="Level check" note="Optional, about 15 minutes" onClick={() => go('calibration')} />
      </div>
      {d.data?.stats && <PersonalBlocks w={d.data.stats} />}
    </Screen>
  );
}
