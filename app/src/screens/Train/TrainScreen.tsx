// Train: one simple list of big cards, each leading into an existing training area.
import { useNav } from '../../ui/stores';
import type { RouteName } from '../../ui/services';
import { Screen } from '../../components/common/ui';
import { Icon } from '../../components/common/icons';

export const TRAIN_ITEMS: { route: RouteName; title: string; note: string }[] = [
  { route: 'openings', title: 'Openings', note: 'Learn and review your lines' },
  { route: 'middlegame', title: 'Middlegames', note: 'Plans and calculation' },
  { route: 'tactics', title: 'Puzzles', note: 'Tactics and your own mistakes' },
  { route: 'endgames', title: 'Endgames', note: 'Win it or hold it' },
  { route: 'modes', title: 'Special games', note: 'Games with a twist' },
];

export function TrainScreen() {
  const go = useNav((n) => n.go);
  return (
    <Screen title="Train" subtitle="Pick one. Each takes 10 to 20 minutes.">
      <ul className="card-grid">
        {TRAIN_ITEMS.map((i) => (
          <li key={i.route}>
            <button type="button" className="big-card" onClick={() => go(i.route)}>
              <span className="big-card-text"><strong>{i.title}</strong><span className="muted small">{i.note}</span></span>
              <Icon name="chevron" />
            </button>
          </li>
        ))}
      </ul>
    </Screen>
  );
}
