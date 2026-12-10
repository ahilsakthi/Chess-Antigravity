// Progress: where you stand (rating, puzzles, readiness), then game history, detailed stats, schedule and level check.
// Settings sit behind the small gear icon; About & licences are reached from Settings.
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { Loading, RowLink, Screen, Stat } from '../../components/common/ui';
import { Icon } from '../../components/common/icons';
import { Day30Card } from '../WarRoom/WarRoomScreen';

export function ProgressScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const d = useAsync(async () => {
    const [cal, puzzle, stats] = await Promise.all([s.training.calibration.status(), s.training.tactics.rating().catch(() => null), s.analytics.warRoom(90).catch(() => null)]);
    return { cal, puzzle, stats };
  }, []);
  const gear = (
    <button type="button" className="icon-btn" aria-label="Settings" onClick={() => go('settings', { from: 'progress' })}><Icon name="gear" /></button>
  );
  return (
    <Screen title="Progress" actions={gear}>
      {d.loading && !d.data && <Loading />}
      {d.data && (
        <>
          <div className="stats stats-3">
            <Stat label="Rating" value={d.data.cal.provisional ? `${d.data.cal.rating} ±` : d.data.cal.rating} {...(d.data.cal.provisional ? { hint: 'provisional' } : {})} />
            <Stat label="Puzzles" value={d.data.puzzle ?? '—'} />
            <Stat label="Readiness" value={d.data.stats ? d.data.stats.readiness === null ? '—' : Math.round(d.data.stats.readiness) : '—'} />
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
    </Screen>
  );
}
