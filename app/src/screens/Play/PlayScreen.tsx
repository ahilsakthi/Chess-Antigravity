// Play: one big Play button. The opponent is Automatic (adaptive, see domain/adaptiveOpponent.ts) unless the player picks a
// rating himself; time control and colour live behind a collapsed "Options" row. Specialist modes are under Train > Special games.
import { useEffect, useState } from 'react';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { BotGameView, LiveGameView } from '../../ui/services';
import { BotGame } from './BotGame';
import { ErrorNote, Loading, Screen } from '../../components/common/ui';
import { LiveGame } from './LiveGame';
import { GameOptions, resolveColor, timeControlOf, useAdaptiveOpponent, useGameOptions } from './gameOptions';
import { MIN_OFFSET, OFFSET_DELTA, START_OFFSET } from '../../domain/adaptiveOpponent';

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

/** Rating the slider starts on when the player first switches from Automatic: his own rating, rounded to 25. */
const sliderStart = (rating: number): number => Math.min(MAX_OPPONENT_ELO, Math.max(MIN_OPPONENT_ELO, Math.round(rating / 25) * 25));
const MIN_OPPONENT_ELO = 600;
const MAX_OPPONENT_ELO = 3000;

function GameSetup({ onStarted }: { onStarted(): void }) {
  const { start, busy, error } = useStartGame();
  const [manualElo, setManualElo] = useState<number | null>(null);
  const { opponent, rating, auto } = useAdaptiveOpponent(manualElo);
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
      <section className="card" aria-label="Opponent strength">
        <h3>Opponent</h3>
        <div className="chip-row" role="radiogroup" aria-label="Opponent strength">
          <button type="button" role="radio" aria-checked={manualElo === null} className={`chip${manualElo === null ? ' selected' : ''}`}
            onClick={() => setManualElo(null)}>Automatic</button>
          <button type="button" role="radio" aria-checked={manualElo !== null} className={`chip${manualElo !== null ? ' selected' : ''}`}
            onClick={() => setManualElo(sliderStart(rating))}>Pick a rating</button>
        </div>
        {/* The rule in numbers, built from the ladder's own constants so the sentence cannot drift from the behaviour. */}
        {manualElo === null ? (
          <p className="small muted">
            {`Automatic plays about ${START_OFFSET} rating points above your own, never closer than ${MIN_OFFSET}: a win raises it ${OFFSET_DELTA.WIN}, a draw ${OFFSET_DELTA.DRAW}, a loss lowers it ${Math.abs(OFFSET_DELTA.LOSS)}${auto ? `, and right now it is about ${auto.approxElo}` : ''}.`}
          </p>
        ) : (
          <>
            <label className="field" htmlFor="opponent-elo">Opponent rating: <strong>{manualElo}</strong>
              <input id="opponent-elo" type="range" min={MIN_OPPONENT_ELO} max={MAX_OPPONENT_ELO} step={25} value={manualElo}
                onChange={(e) => setManualElo(Number(e.target.value))} />
            </label>
            <p className="small muted">The opponent plays at this strength, whatever your own rating is. 600 is a beginner, 3000 is a very strong engine.</p>
          </>
        )}
      </section>
      <GameOptions o={o} startOpen />
      <ErrorNote error={error} />
    </Screen>
  );
}
