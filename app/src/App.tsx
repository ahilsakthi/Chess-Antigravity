// App shell: state-based routing (no router lib), bottom navigation, light/dark theme via CSS variables.
import { useEffect, type ReactElement } from 'react';
import { ServicesProvider, useServices } from './ui/ServicesContext';
import { useNav, useUi } from './ui/stores';
import type { AppServices, RouteName } from './ui/services';
import { PlayScreen } from './screens/Play/PlayScreen';
import { OpeningsScreen } from './screens/Openings/OpeningsScreen';
import { MiddlegameScreen } from './screens/Middlegame/MiddlegameScreen';
import { TacticsScreen } from './screens/Tactics/TacticsScreen';
import { EndgamesScreen } from './screens/Endgames/EndgamesScreen';
import { WarRoomScreen } from './screens/WarRoom/WarRoomScreen';
import { SettingsScreen } from './screens/Settings/SettingsScreen';
import { ReviewScreen } from './screens/Review/ReviewScreen';
import { PlanScreen } from './screens/Plan/PlanScreen';
import { CalibrationScreen } from './screens/Calibration/CalibrationScreen';
import { MoreScreen } from './screens/More/MoreScreen';
import { AboutScreen } from './screens/About/AboutScreen';
import { onDeepLink, parseSharedPgnUrl } from './platform/deepLinks';

const NAV: { route: RouteName; label: string; icon: string }[] = [
  { route: 'play', label: 'Play', icon: '♟' },
  { route: 'openings', label: 'Openings', icon: '📖' },
  { route: 'middlegame', label: 'Middle', icon: '♞' },
  { route: 'tactics', label: 'Tactics', icon: '⚡' },
  { route: 'endgames', label: 'Endgames', icon: '♔' },
  { route: 'warroom', label: 'War Room', icon: '📊' },
  { route: 'more', label: 'More', icon: '☰' },
];
const MORE_ROUTES: RouteName[] = ['more', 'plan', 'review', 'calibration', 'settings', 'about'];

const SCREENS: Record<RouteName, () => ReactElement> = {
  play: PlayScreen, openings: OpeningsScreen, middlegame: MiddlegameScreen, tactics: TacticsScreen, endgames: EndgamesScreen,
  warroom: WarRoomScreen, settings: SettingsScreen, review: ReviewScreen, plan: PlanScreen, calibration: CalibrationScreen, about: AboutScreen, more: MoreScreen,
};

export function App({ services }: { services: AppServices }) {
  return <ServicesProvider services={services}><Shell /></ServicesProvider>;
}

function Shell() {
  const s = useServices();
  const { route, go, locked, params } = useNav();
  const theme = useUi((u) => u.theme);
  const setTheme = useUi((u) => u.setTheme);

  useEffect(() => {
    // On every app start: restore an active game and lock the player into it (§6.1.1, Invariant 2).
    void s.gameService.getActiveGame().then((g) => { if (g) go('play'); }, () => undefined);
    void s.settings.get().then((p) => setTheme(p.theme), () => undefined);
  }, [s, go, setTheme]);

  // Share-to-app (FR-LICH-05): a PGN shared from another Android app opens the Review screen's import box, unless a live
  // game is running (then it is kept until the game ends: nothing interrupts a game).
  useEffect(() => onDeepLink((url) => {
    const pgn = parseSharedPgnUrl(url);
    if (!pgn) return;
    useUi.getState().setSharedPgn(pgn);
    if (!useNav.getState().locked) go('review');
  }), [go]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
  }, [theme]);

  const Current = SCREENS[route];
  return (
    <div className="app">
      <main className="app-main" key={`${route}:${params.gameId ?? ''}`}><Current /></main>
      {!locked && (
        <nav className="bottom-nav" aria-label="Main">
          {NAV.map((n) => {
            const current = n.route === route || (n.route === 'more' && MORE_ROUTES.includes(route));
            return (
              <button key={n.route} type="button" className={`nav-btn${current ? ' active' : ''}`} aria-current={current ? 'page' : undefined} onClick={() => go(n.route)}>
                <span className="nav-icon" aria-hidden="true">{n.icon}</span><span className="nav-label">{n.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
