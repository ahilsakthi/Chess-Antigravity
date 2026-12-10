// Train: what to work on right now, from live counts, then the areas that are always open.
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import type { RouteName } from '../../ui/services';
import { Screen } from '../../components/common/ui';
import { Icon } from '../../components/common/icons';
import { plainTheme } from '../../domain/themeNames';

export const TRAIN_ITEMS: { route: RouteName; title: string; note: string }[] = [
  { route: 'openings', title: 'Openings', note: 'Learn and review your lines' },
  { route: 'middlegame', title: 'Middlegames', note: 'Plans and calculation' },
  { route: 'tactics', title: 'Puzzles', note: 'Tactics and your own mistakes' },
  { route: 'endgames', title: 'Endgames', note: 'Win it or hold it' },
  { route: 'modes', title: 'Special games', note: 'Games with a twist' },
];

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function TrainScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  // Every line here is a live count, never a fixed number: a card that cannot load says so instead of showing a stale one.
  const d = useAsync(async () => {
    const [sets, due, alerts] = await Promise.all([
      s.training.repertoire.list().catch(() => null),
      s.training.journal.due().catch(() => null),
      s.training.openings.trapAlerts().catch(() => null),
    ]);
    return { sets, due, alerts };
  }, []);
  const sets = d.data?.sets ?? null;
  const dueLines = sets ? sets.reduce((n, a) => n + (a.dueCount || 0), 0) : null;
  const firstSet = sets && sets.length ? [...sets].sort((a, b) => b.dueCount - a.dueCount)[0]! : null;
  const due = d.data?.due ?? null;
  const topTheme = due && due.length ? plainTheme([...due].sort((a, b) => b.streak - a.streak)[0]!.theme).name.toLowerCase() : null;
  const alerts = d.data?.alerts ?? null;

  const openingsNote = dueLines === null
    ? 'Your opening sets could not load. Try again from Every area below.'
    : dueLines === 0
      ? 'Nothing is due today. Your sets are under Every area below.'
      : `${count(dueLines, 'line', 'lines')} due today${firstSet ? `, most of them in ${firstSet.name}` : ''}.`;
  const afterNote = due === null
    ? 'Your game mistakes could not load. Try again from Every area below.'
    : due.length === 0
      ? 'No mistake from your games is due. Play a game and this fills in.'
      : `${count(due.length, 'mistake', 'mistakes')} from your games ${due.length === 1 ? 'is' : 'are'} due${topTheme ? `. The one that keeps coming back: ${topTheme}` : ''}.`;
  const ideasNote = alerts === null
    ? 'Trap alerts could not load. Try again from Every area below.'
    : alerts.length === 0
      ? 'No trap or new line found in the openings you play yet.'
      : `${count(alerts.length, 'trap or new line', 'traps and new lines')} found in the openings you play.`;

  // A card is only a button when there is something behind it: nothing due means no drill to start, so it reads as a
  // plain note instead of a tap that leads nowhere.
  const card = (title: string, note: string, goTo: RouteName | null, loading: boolean) => (
    <li>
      {goTo ? (
        <button type="button" className="big-card" onClick={() => go(goTo)}>
          <span className="big-card-text"><strong>{title}</strong><span className="muted small">{note}</span></span>
          <Icon name="chevron" />
        </button>
      ) : (
        <div className="big-card big-card-flat">
          <span className="big-card-text"><strong>{title}</strong><span className="muted small">{loading ? 'Checking…' : note}</span></span>
        </div>
      )}
    </li>
  );

  return (
    <Screen title="Train" subtitle="What to work on now, then the areas that are always open.">
      <ul className="card-grid">
        {card('My openings', openingsNote, dueLines && dueLines > 0 ? 'openings' : null, !!d.loading && !d.data)}
        {card('After games', afterNote, due && due.length > 0 ? 'tactics' : null, !!d.loading && !d.data)}
        {card('New ideas', ideasNote, alerts && alerts.length > 0 ? 'openings' : null, !!d.loading && !d.data)}
      </ul>
      {due && due.length === 0 && (
        <p className="small muted">Your finished games are on Progress, under Game history.</p>
      )}
      <h2 className="section-title">Every area</h2>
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
