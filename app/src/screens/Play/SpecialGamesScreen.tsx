// Train > Special games: games with a twist (coached, squeeze, tricky opponent, bad/good starting positions, long day),
// plus sparring against a Lichess bot. Opponent strength follows the same adaptive rule as Play.
import { useState } from 'react';
import { useStartGame } from '../../ui/useStartGame';
import type { BotGameView } from '../../ui/services';
import { useNav } from '../../ui/stores';
import { ErrorNote, Screen } from '../../components/common/ui';
import { BotSparringCard } from './BotGame';
import { pickBandedStart } from './bandedStarts';
import { FIRST_CLASSICAL, GameOptions, resolveColor, timeControlOf, useAdaptiveOpponent, useGameOptions } from './gameOptions';
import { SPECIAL_MODES, type SpecialId } from './specialModes';
import { TIME_PRESETS } from './timeControls';

export function SpecialGamesScreen() {
  const go = useNav((n) => n.go);
  const { start, busy, error } = useStartGame();
  const { opponent } = useAdaptiveOpponent();
  const o = useGameOptions();
  const [pick, setPick] = useState<SpecialId>('COACHING');
  const [localError, setLocalError] = useState<string | null>(null);
  const sp = SPECIAL_MODES.find((m) => m.id === pick)!;

  const onStart = async () => {
    if (!opponent) return;
    setLocalError(null);
    const color = resolveColor(o.color);
    let startingFen: string | undefined;
    if (sp.banded) {
      // H-9: eval-banded, engine-verified starts (content/modes/_banded_starts.json).
      const banded = pickBandedStart(sp.banded, color);
      if (!banded) { setLocalError('No starting positions for this game are installed.'); return; }
      startingFen = banded.fen;
    }
    // FR-TOUR-02: the long-day game is a FULL CLASSICAL game.
    const tc = sp.classical && (o.useCustom || !TIME_PRESETS[o.presetIdx]?.classical) ? timeControlOf({ ...o, useCustom: false, presetIdx: FIRST_CLASSICAL }) : timeControlOf(o);
    await start({ mode: sp.mode, engineProfile: sp.profile ?? opponent.profile, engineStrengthCap: opponent.strengthCap, playerColor: color, timeControl: tc, startingFen, touchMoveStrict: o.touch });
  };

  return (
    <Screen title="Special games">
      <div className="choice-list" role="radiogroup" aria-label="Special game">
        {SPECIAL_MODES.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={pick === m.id} className={`choice${pick === m.id ? ' selected' : ''}`} onClick={() => setPick(m.id)}>
            <strong>{m.name}</strong><span className="small muted">{m.desc}</span>
          </button>
        ))}
      </div>
      <GameOptions o={o} classicalOnly={!!sp.classical} />
      <ErrorNote error={localError ?? error} />
      <button type="button" className="btn btn-primary btn-block btn-big" disabled={busy || !opponent} onClick={() => void onStart()}>Start game</button>
      <h2 className="section-title">Against a Lichess bot</h2>
      <BotSparringCard onStarted={(_v: BotGameView) => go('play')} />
    </Screen>
  );
}
