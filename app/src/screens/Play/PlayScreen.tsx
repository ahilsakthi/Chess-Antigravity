// Play: one big Play button. The opponent is chosen automatically (adaptive, see domain/adaptiveOpponent.ts);
// time control and colour live behind a collapsed "Options" row. Specialist modes are under Train > Special games.
import { useEffect, useState } from 'react';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { BotGameView, LiveGameView } from '../../ui/services';
import { BotGame } from './BotGame';
import { ErrorNote, Loading, Screen } from '../../components/common/ui';
import { LiveGame } from './LiveGame';
import { GameOptions, resolveColor, timeControlOf, useAdaptiveOpponent, useGameOptions } from './gameOptions';

export function PlayScreen() {
  const s = useServices();
  const [active, setActive] = useState<LiveGameView | null | undefined>(undefined);
  const [bot, setBot] = useState<BotGameView | null>(null);
  const load = () => s.gameService.getActiveGame().then(setActive, () => setActive(null));
  // On mount (and on every return to this tab) lock the player into an active game (§6.1.1).
  useEffect(() => {
    void load();
    void s.lichess.bot.current().then((b) => setBot(b && b.ongoing ? b : null), () => setBot(null));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (active === undefined) return <Screen title="Play"><Loading /></Screen>;
  if (active) return <LiveGame key={active.id} initial={active} onExit={() => setActive(null)} />;
  if (bot) return <BotGame key={bot.lichessGameId} initial={bot} onExit={() => setBot(null)} />;
  return <GameSetup onStarted={() => void load()} />;
}

function GameSetup({ onStarted }: { onStarted(): void }) {
  const { start, busy, error } = useStartGame();
  const { opponent } = useAdaptiveOpponent();
  const o = useGameOptions();
  const onStart = async () => {
    if (!opponent) return;
    await start({ mode: 'SPARRING', engineProfile: opponent.profile, engineStrengthCap: opponent.strengthCap, playerColor: resolveColor(o.color), timeControl: timeControlOf(o), touchMoveStrict: o.touch });
    onStarted();
  };
  return (
    <Screen title="Chess Instinct">
      <div className="hero">
        <button type="button" className="btn btn-primary btn-hero" disabled={busy || !opponent} onClick={() => void onStart()}>Play</button>
        <p className="hero-note muted">{opponent ? `Opponent strength: about ${opponent.approxElo}` : ' '}</p>
      </div>
      <GameOptions o={o} startOpen />
      <ErrorNote error={error} />
    </Screen>
  );
}
