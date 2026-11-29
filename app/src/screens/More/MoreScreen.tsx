import { useNav } from '../../ui/stores';
import type { RouteName } from '../../ui/services';
import { Screen } from '../../components/common/ui';

const ITEMS: { route: RouteName; title: string; desc: string }[] = [
  { route: 'plan', title: "Today's plan", desc: 'Daily session, week plan and tournament countdown' },
  { route: 'review', title: 'Review games', desc: 'Replay finished games with explanations' },
  { route: 'calibration', title: 'Calibration', desc: 'Phone speed test, assessment games, puzzle test' },
  { route: 'settings', title: 'Settings', desc: 'Lichess, backup, reports, engine' },
  { route: 'about', title: 'About & licences', desc: 'Licences, source code and notices' },
];

export function MoreScreen() {
  const go = useNav((n) => n.go);
  return (
    <Screen title="More">
      <ul className="list">
        {ITEMS.map((i) => (
          <li key={i.route}><button type="button" className="list-item" onClick={() => go(i.route)}><strong>{i.title}</strong><span className="small muted">{i.desc}</span></button></li>
        ))}
      </ul>
    </Screen>
  );
}
