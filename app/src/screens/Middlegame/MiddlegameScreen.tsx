// Middlegame Crucible: 5 Pillars (FR-MID-04), Blind Gym (FR-MID-03), GM Solitaire (FR-MID-02), Only-Move (FR-MID-05),
// Pawn-structure playbooks (FR-MID-01), Chaos Arena (FR-MID-06).
import { useState } from 'react';
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { MiddlegameExercise } from '../../ui/services';
import { DrillBoard } from '../../components/board/DrillBoard';
import { Card, ErrorNote, Loading, Screen, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';

type Tab = 'pillars' | 'blind' | 'solitaire' | 'onlymove' | 'structures' | 'chaos';

/** Chaos Arena starting positions (material imbalances). Demo presets; curated sets come from CONTENT. */
const CHAOS_POSITIONS = [
  { name: 'Queen vs rook + bishop + pawn', fen: '2r1k3/3b4/4p3/8/8/8/3Q4/4K3 w - - 0 1' },
  { name: 'Two rooks vs queen', fen: '3qk3/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQ - 0 1' },
];

export function MiddlegameScreen() {
  const [tab, setTab] = useState<Tab>('pillars');
  return (
    <Screen title="Middlegame" subtitle="Planning, pawn structures and calculating without moving the pieces.">
      <Tabs<Tab> label="Middlegame sections" value={tab} onChange={setTab} tabs={[
        { id: 'pillars', label: '5 Pillars' }, { id: 'blind', label: 'Blind Gym' }, { id: 'solitaire', label: 'GM Solitaire' },
        { id: 'onlymove', label: 'Only-Move' }, { id: 'structures', label: 'Structures' }, { id: 'chaos', label: 'Chaos' },
      ]} />
      {tab === 'pillars' && <Pillars />}
      {tab === 'blind' && <BlindGym />}
      {tab === 'solitaire' && <ExerciseRunner kind="SOLITAIRE" withPlan />}
      {tab === 'onlymove' && <ExerciseRunner kind="ONLY_MOVE" />}
      {tab === 'structures' && <ExerciseRunner kind="STRUCTURE" />}
      {tab === 'chaos' && <Chaos />}
    </Screen>
  );
}

function Pillars() {
  const s = useServices();
  const p = useAsync(() => s.training.middlegame.pillars(), []);
  const [pillar, setPillar] = useState<string | null>(null);
  if (pillar) return <><button type="button" className="btn" onClick={() => setPillar(null)}>All pillars</button><ExerciseRunner kind="PILLAR" pillar={pillar} /></>;
  return (
    <>
      {p.loading && <Loading />}
      <ErrorNote error={p.error} />
      {p.data?.map((x) => (
        <Card key={x.id} title={x.id === 'prophylaxis' ? <Term id="prophylaxis">{x.name}</Term> : x.name}>
          <p className="small">{x.plain}</p>
          <div className="meter"><span style={{ width: `${(100 * x.done) / Math.max(1, x.total)}%` }} /></div>
          <p className="small muted">{x.done}/{x.total} done</p>
          <button type="button" className="btn" onClick={() => setPillar(x.id)}>Train</button>
        </Card>
      ))}
    </>
  );
}

function BlindGym() {
  const s = useServices();
  const prefs = useAsync(() => s.settings.get(), []);
  const [fading, setFading] = useState<boolean | null>(null);
  const fade = fading ?? prefs.data?.fadingBoardDefault ?? false;
  return (
    <>
      <Card>
        <p className="small">Dragging is off: type your moves on the keypad (or tap squares). Your whole answer is committed before you see feedback.</p>
        <label className="toggle"><input type="checkbox" checked={fade} onChange={(e) => setFading(e.target.checked)} /> Fading board (pieces disappear after 60 seconds)</label>
      </Card>
      <ExerciseRunner kind="BLIND" blind fading={fade} />
    </>
  );
}

function ExerciseRunner({ kind, pillar, blind, fading, withPlan }: { kind: MiddlegameExercise['kind']; pillar?: string; blind?: boolean; fading?: boolean; withPlan?: boolean }) {
  const s = useServices();
  const list = useAsync(() => s.training.middlegame.list(kind, pillar), [kind, pillar]);
  const [i, setI] = useState(0);
  const [plan, setPlan] = useState('');
  const [streak, setStreak] = useState(0);
  const [over, setOver] = useState(false);
  if (list.loading) return <Loading />;
  if (!list.data) return <ErrorNote error={list.error} />;
  const ex = list.data[i % Math.max(1, list.data.length)];
  if (!ex) return <p className="muted">No exercises available yet.</p>;
  if (over) return <Card title="Run over" tone="warn"><p>Only-move streak: {streak}.</p><button type="button" className="btn" onClick={() => { setOver(false); setStreak(0); }}>Try again</button></Card>;
  return (
    <DrillBoard key={`${ex.id}-${i}`} fen={ex.fen} playerColor={ex.playerColor} blind={blind} fading={fading}
      header={(
        <div>
          <h3>{ex.title}</h3>
          <p className="small">{ex.prompt}</p>
          {kind === 'ONLY_MOVE' && <p className="small muted">Streak: {streak}</p>}
          {withPlan && <label className="field">Your plan (one sentence)<input value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="e.g. Pressure e5, then castle" /></label>}
        </div>
      )}
      onAnswer={async (uci) => {
        const r = await s.training.middlegame.submit(ex.id, { uciLine: [uci], plan: withPlan ? plan : undefined });
        if (kind === 'ONLY_MOVE') { if (r.correct) setStreak((n) => n + 1); }
        return { correct: r.correct, text: `${r.correct ? '' : `Answer: ${r.expectedSan}. `}${r.explanation}` };
      }}
      onNext={() => { setPlan(''); setI(i + 1); }} />
  );
}

function Chaos() {
  const { start, error, busy } = useStartGame();
  return (
    <Card title="Chaos & material-imbalance arena">
      <p className="small">Unusual material balances. Tournament rules: no feedback until the game ends.</p>
      {CHAOS_POSITIONS.map((p) => (
        <button key={p.name} type="button" className="btn btn-block" disabled={busy}
          onClick={() => void start({ mode: 'CHAOS', engineProfile: 'LADDER_CLUB_PLUS', playerColor: 'WHITE', timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' }, startingFen: p.fen })}>
          {p.name}
        </button>
      ))}
      <ErrorNote error={error} />
    </Card>
  );
}
