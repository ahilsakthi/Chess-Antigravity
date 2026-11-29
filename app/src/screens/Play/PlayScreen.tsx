// Arena: ladder level picker, specialist modes, labs, time control, colour, touch-move, start → live game.
import { useEffect, useState } from 'react';
import type { Color, EngineProfile, GameMode } from '../../shared/types';
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { BotGameView, LiveGameView } from '../../ui/services';
import { BotGame, BotSparringCard } from './BotGame';
import { Card, ErrorNote, Loading, Screen } from '../../components/common/ui';
import { LiveGame } from './LiveGame';
import { TIME_PRESETS } from './timeControls';
import { pickBandedStart } from './bandedStarts';

type Step = 'SPARRING' | 'CLUB_PLUS' | 'MASTER' | 'HARD';
type Special = 'NONE' | 'COACHING' | 'BOA' | 'NIGHTMARE' | 'TORTURE' | 'SWINDLE' | 'CONVERSION' | 'FATIGUE';

const BAND_NOTE = {
  SWINDLE: 'You start clearly worse (about −3 to −5.5 pawns) and must make the game as hard as possible to win.',
  CONVERSION: 'You start better (about +1.3 to +2.2 pawns) and must turn it into a win.',
  TORTURE: 'You start down material but still in the game (about −1.5 to −4 pawns).',
} as const;

const STEP_PROFILE: Record<Step, EngineProfile> = {
  SPARRING: 'LADDER_SPARRING_HUMANLIKE', CLUB_PLUS: 'LADDER_CLUB_PLUS', MASTER: 'LADDER_MASTER', HARD: 'LADDER_HARD_APEX',
};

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
  return <GameSetup onStarted={() => void load()} onBotStarted={setBot} />;
}

function GameSetup({ onStarted, onBotStarted }: { onStarted(): void; onBotStarted(v: BotGameView): void }) {
  const s = useServices();
  const engine = useAsync(() => s.settings.engineStatus(), []);
  const cal = useAsync(() => s.training.calibration.status(), []);
  const prefs = useAsync(() => s.settings.get(), []);
  const { start, busy, error } = useStartGame();
  const [localError, setLocalError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('SPARRING');
  const [special, setSpecial] = useState<Special>('NONE');
  const [presetIdx, setPresetIdx] = useState(3);
  const [custom, setCustom] = useState({ min: 30, inc: 15 });
  const [useCustom, setUseCustom] = useState(false);
  const [color, setColor] = useState<Color | 'RANDOM'>('WHITE');
  const [touchMove, setTouchMove] = useState<boolean | null>(null);

  const lc0 = engine.data?.lc0Enabled ?? false;
  const rating = cal.data?.calibratedRating ?? cal.data?.seedRating ?? 1608;
  const touch = touchMove ?? prefs.data?.touchMoveDefault ?? false;

  const steps: { id: Step; name: string; desc: string }[] = [
    { id: 'SPARRING', name: lc0 ? 'Sparring (human-like)' : 'Sparring (Stockfish)', desc: `Near your level (~${rating}). Realistic games you can win and lose.` },
    { id: 'CLUB_PLUS', name: 'Club+', desc: 'Well above your level. Punishes sloppy moves.' },
    { id: 'MASTER', name: 'Master', desc: 'Titled-player strength, no handicap.' },
    { id: 'HARD', name: 'Hard (Apex)', desc: 'Full strength. A benchmark — winning is not the expectation.' },
  ];
  const specials: { id: Special; name: string; desc: string }[] = [
    { id: 'NONE', name: 'Standard game', desc: 'Tournament rules. Feedback after the game.' },
    { id: 'COACHING', name: 'Coaching Mode', desc: 'The coach pauses after each inaccuracy, mistake or blunder (still no take-backs).' },
    { id: 'BOA', name: lc0 ? 'Positional Boa' : 'Boa (Stockfish)', desc: 'Slow squeezing and prevention of your plans.' },
    { id: 'NIGHTMARE', name: 'Practical Nightmare', desc: 'Sound moves chosen to be hard for humans. May think longer.' },
    { id: 'TORTURE', name: 'Asymmetric Torture', desc: 'Start down material and fight back.' },
    { id: 'SWINDLE', name: 'Swindle / Anti-tilt lab', desc: 'Start clearly worse (−3 to −5.5) and make it hard to win.' },
    { id: 'CONVERSION', name: 'Clutch Conversion lab', desc: 'Start better (+1.3 to +2.2) and turn it into a win.' },
    { id: 'FATIGUE', name: 'Round-7 Fatigue Gauntlet', desc: 'A full classical game, then a 20-minute only-move sprint.' },
  ];

  // FR-TOUR-02: the Fatigue Gauntlet is a FULL CLASSICAL game, so only classical time controls are offered for it.
  const fatigue = special === 'FATIGUE';
  const timeOk = (i: number) => !fatigue || TIME_PRESETS[i]?.classical === true;
  const chooseSpecial = (id: Special) => {
    setSpecial(id);
    if (id === 'FATIGUE') { setUseCustom(false); if (!TIME_PRESETS[presetIdx]?.classical) setPresetIdx(TIME_PRESETS.findIndex((p) => p.classical)); }
  };

  const cap = step === 'SPARRING' ? rating : step === 'CLUB_PLUS' ? rating + 300 : step === 'MASTER' ? 2400 : undefined;

  const onStart = async () => {
    setLocalError(null);
    const playerColor: Color = color === 'RANDOM' ? (Math.random() < 0.5 ? 'WHITE' : 'BLACK') : color;
    const tc = useCustom ? { initialSec: custom.min * 60, incrementSec: custom.inc, preset: 'custom' } : (({ label: _l, classical: _c, note: _n, ...t }) => t)(TIME_PRESETS[presetIdx]!);
    let mode: GameMode = 'SPARRING';
    let profile: EngineProfile = STEP_PROFILE[step];
    let startingFen: string | undefined;
    switch (special) {
      case 'COACHING': mode = 'COACHING'; break;
      case 'BOA': profile = 'BOA'; break;
      case 'NIGHTMARE': profile = 'PRACTICAL_NIGHTMARE'; break;
      // H-9: eval-banded, engine-verified starts (content/modes/_banded_starts.json, tools/build_banded_starts.ts).
      case 'TORTURE': case 'SWINDLE': case 'CONVERSION': {
        mode = special;
        const banded = pickBandedStart(special, playerColor);
        if (!banded) { setLocalError(`No verified starting positions are installed for ${special.toLowerCase()} mode.`); return; }
        startingFen = banded.fen;
        break;
      }
      case 'FATIGUE': mode = 'FATIGUE'; break;
      default: break;
    }
    await start({ mode, engineProfile: profile, engineStrengthCap: cap, playerColor, timeControl: tc, startingFen, touchMoveStrict: touch });
    onStarted();
  };

  return (
    <Screen title="Play" subtitle="Clocks always on. No take-backs, no hints during the game.">
      <Card title="1 · Opponent strength">
        <div className="choice-list" role="radiogroup" aria-label="Ladder level">
          {steps.map((st) => (
            <button key={st.id} type="button" role="radio" aria-checked={step === st.id} className={`choice${step === st.id ? ' selected' : ''}`} onClick={() => setStep(st.id)}>
              <strong>{st.name}</strong><span className="small muted">{st.desc}</span>
            </button>
          ))}
        </div>
        {!lc0 && engine.data && <p className="small muted">This phone runs the Stockfish versions of Sparring and Boa (the human-like engine needs a faster phone).</p>}
      </Card>
      <Card title="2 · Mode">
        <div className="choice-list" role="radiogroup" aria-label="Mode">
          {specials.map((sp) => (
            <button key={sp.id} type="button" role="radio" aria-checked={special === sp.id} className={`choice${special === sp.id ? ' selected' : ''}`} onClick={() => chooseSpecial(sp.id)}>
              <strong>{sp.name}</strong><span className="small muted">{sp.desc}</span>
            </button>
          ))}
        </div>
        {special !== 'NONE' && special !== 'COACHING' && <p className="small muted">Opponent strength is capped at the ladder step chosen above.</p>}
        {(special === 'SWINDLE' || special === 'CONVERSION' || special === 'TORTURE') && (
          <p className="small muted">{BAND_NOTE[special]} Each start is a real middlegame position that Stockfish checked is inside that range. A different one is chosen every game.</p>
        )}
      </Card>
      <Card title="3 · Time control">
        <div className="chip-row" role="radiogroup" aria-label="Time control">
          {TIME_PRESETS.map((p, i) => (
            <button key={p.preset} type="button" role="radio" aria-checked={!useCustom && presetIdx === i} className={`chip${!useCustom && presetIdx === i ? ' selected' : ''}`}
              disabled={!timeOk(i)} onClick={() => { setUseCustom(false); setPresetIdx(i); }} title={p.note}>
              {p.label}{p.classical && <span className="badge">Classical</span>}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={useCustom} disabled={fatigue} className={`chip${useCustom ? ' selected' : ''}`} onClick={() => setUseCustom(true)}>Custom</button>
        </div>
        {fatigue && <p className="small muted">The Fatigue Gauntlet is a full classical game, followed by a 20-minute Only-Move sprint.</p>}
        {!useCustom && TIME_PRESETS[presetIdx]?.note && <p className="small muted">{TIME_PRESETS[presetIdx]!.note}</p>}
        {useCustom && (
          <div className="row">
            <label className="field">Minutes<input type="number" min={1} max={180} value={custom.min} onChange={(e) => setCustom({ ...custom, min: Number(e.target.value) || 1 })} /></label>
            <label className="field">Increment (s)<input type="number" min={0} max={60} value={custom.inc} onChange={(e) => setCustom({ ...custom, inc: Number(e.target.value) || 0 })} /></label>
          </div>
        )}
      </Card>
      <Card title="4 · Colour & rules">
        <div className="chip-row" role="radiogroup" aria-label="Colour">
          {(['WHITE', 'BLACK', 'RANDOM'] as const).map((c) => (
            <button key={c} type="button" role="radio" aria-checked={color === c} className={`chip${color === c ? ' selected' : ''}`} onClick={() => setColor(c)}>
              {c === 'WHITE' ? 'White' : c === 'BLACK' ? 'Black' : 'Random'}
            </button>
          ))}
        </div>
        <label className="toggle"><input type="checkbox" checked={touch} onChange={(e) => setTouchMove(e.target.checked)} /> Touch-move (a touched piece must be moved)</label>
      </Card>
      <ErrorNote error={localError ?? error ?? engine.error} />
      <button type="button" className="btn btn-primary btn-block btn-big" disabled={busy} onClick={() => void onStart()}>Start game</button>
      <BotSparringCard onStarted={onBotStarted} />
    </Screen>
  );
}
