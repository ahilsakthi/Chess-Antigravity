// Middlegame Crucible: 5 Pillars (FR-MID-04), Blind Gym (FR-MID-03), GM Solitaire (FR-MID-02), Only-Move (FR-MID-05),
// Pawn-structure playbooks (FR-MID-01), Chaos Arena (FR-MID-06), weekly check (FR-MID-07).
import { useState } from 'react';
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { MiddlegameKind } from '../../ui/services';
import { DrillBoard } from '../../components/board/DrillBoard';
import { Card, ErrorNote, Loading, Screen, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';

type Tab = 'pillars' | 'blind' | 'solitaire' | 'onlymove' | 'structures' | 'chaos' | 'weekly';

export function MiddlegameScreen() {
  const [tab, setTab] = useState<Tab>('pillars');
  return (
    <Screen title="Middlegame" subtitle="Planning, pawn structures and calculating without moving the pieces.">
      <Tabs<Tab> label="Middlegame sections" value={tab} onChange={setTab} tabs={[
        { id: 'pillars', label: '5 Pillars' }, { id: 'blind', label: 'Blind Gym' }, { id: 'solitaire', label: 'GM Solitaire' },
        { id: 'onlymove', label: 'Only-Move' }, { id: 'structures', label: 'Structures' }, { id: 'chaos', label: 'Chaos' }, { id: 'weekly', label: 'Weekly check' },
      ]} />
      {tab === 'pillars' && <Pillars />}
      {tab === 'blind' && <BlindGym />}
      {tab === 'solitaire' && <ExerciseRunner kind="SOLITAIRE" withPlan />}
      {tab === 'onlymove' && <ExerciseRunner kind="ONLY_MOVE" />}
      {tab === 'structures' && <Structures />}
      {tab === 'chaos' && <Chaos />}
      {tab === 'weekly' && <Weekly />}
    </Screen>
  );
}

function Pillars() {
  const s = useServices();
  const p = useAsync(() => s.training.middlegame.pillars(), []);
  const [pillar, setPillar] = useState<string | null>(null);
  if (pillar) return <><button type="button" className="btn" onClick={() => setPillar(null)}>All pillars</button><ExerciseRunner kind="PILLAR" pillar={pillar} withPlan={pillar === 'prophylaxis'} /></>;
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
        <p className="small">Dragging is off: type your moves on the keypad. Play the announced moves in your head, then give your whole line — the opponent&apos;s replies are told to you, and nothing is graded until the line is complete.</p>
        <label className="toggle"><input type="checkbox" checked={fade} onChange={(e) => setFading(e.target.checked)} /> Fading board (pieces disappear after 60 seconds)</label>
      </Card>
      <ExerciseRunner kind="BLIND" blind fading={fade} />
    </>
  );
}

function ExerciseRunner({ kind, pillar, blind, fading, withPlan, structure, assessment }: {
  kind: MiddlegameKind; pillar?: string; blind?: boolean; fading?: boolean; withPlan?: boolean; structure?: string; assessment?: boolean;
}) {
  const s = useServices();
  const list = useAsync(() => s.training.middlegame.list(kind, pillar, structure ? { structure } : undefined), [kind, pillar, structure]);
  const [i, setI] = useState(0);
  const [plan, setPlan] = useState('');
  const [streak, setStreak] = useState(0);
  const [over, setOver] = useState(false);
  const [lost, setLost] = useState(false);
  const [t0, setT0] = useState(() => Date.now());
  if (list.loading) return <Loading />;
  if (!list.data) return <ErrorNote error={list.error} />;
  if (assessment && i >= list.data.length && list.data.length > 0) return <Card title="Weekly check done" tone="ok"><p>Your results feed next week&apos;s plan.</p></Card>;
  const ex = list.data[i % Math.max(1, list.data.length)];
  if (!ex) return <p className="muted">{kind === 'SOLITAIRE' ? 'No annotated model games are installed yet.' : 'No exercises available yet.'}</p>;
  if (over) return <Card title="Run over" tone="warn"><p>Only-move streak: {streak}.</p><button type="button" className="btn" onClick={() => { setOver(false); setStreak(0); }}>Try again</button></Card>;
  const multi = (ex.requiredMoves ?? 1) > 1;
  const announced = ex.announcedSan ?? [];
  const solveFen = ex.solveFen ?? ex.fen;
  const grade = async (line: string[]) => {
    const r = await s.training.middlegame.submit(ex.id, { uciLine: line, plan: withPlan && plan.trim() ? plan : undefined, blind: !!blind, fading: !!fading, timeMs: Date.now() - t0, assessment: !!assessment });
    if (kind === 'ONLY_MOVE') { if (r.correct) setStreak((n) => n + 1); else setLost(true); }
    const sol = r.solutionSan?.length ? r.solutionSan.join(' ') : r.expectedSan;
    return { correct: r.correct, text: `${r.correct ? '' : `Answer: ${sol}. `}${r.explanation}` };
  };
  const view = blind && announced.length ? { fen: ex.fen, answerFen: solveFen } : { fen: solveFen };
  return (
    <DrillBoard key={`${ex.id}-${i}`} {...view} playerColor={ex.playerColor} blind={blind} fading={fading}
      header={(
        <div>
          <h3>{ex.title}</h3>
          <p className="small">{ex.prompt}</p>
          {ex.difficulty && <p className="small muted">Level {ex.difficulty}{ex.structure ? ` · ${ex.structure.replace(/_/g, ' ').toLowerCase()}` : ''}{multi ? ` · give ${ex.requiredMoves} moves` : ''}</p>}
          {kind === 'ONLY_MOVE' && <p className="small muted">Streak: {streak}</p>}
          {withPlan && <label className="field">Your plan (one sentence)<input value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="e.g. Pressure e5, then castle" /></label>}
        </div>
      )}
      {...(multi
        ? { onStep: (line: string[]) => s.training.middlegame.reply(ex.id, line), onComplete: grade }
        : { onAnswer: (uci: string) => grade([uci]) })}
      onNext={() => { setPlan(''); setI(i + 1); setT0(Date.now()); if (lost) { setLost(false); setOver(true); } }} />
  );
}

function Structures() {
  const s = useServices();
  const books = useAsync(() => s.training.middlegame.playbooks(), []);
  const [open, setOpen] = useState<string | null>(null);
  const [drill, setDrill] = useState<string | null>(null);
  if (drill !== null) return <><button type="button" className="btn" onClick={() => setDrill(null)}>All structures</button><ExerciseRunner kind="STRUCTURE" structure={drill || undefined} /></>;
  return (
    <>
      <Card title="12 core pawn structures">
        <p className="small">Plans, pawn breaks and good squares for each side. Structures your repertoire reaches are drilled first.</p>
        <button type="button" className="btn" onClick={() => setDrill('')}>Drill all structures</button>
      </Card>
      {books.loading && <Loading />}
      <ErrorNote error={books.error} />
      {books.data?.map((b) => (
        <Card key={b.id} title={b.title}>
          <p className="small">{b.summary}</p>
          {open === b.id && (
            <div className="small">
              <strong>White&apos;s plans</strong><ul>{b.plansWhite.map((x) => <li key={x}>{x}</li>)}</ul>
              <strong>Black&apos;s plans</strong><ul>{b.plansBlack.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          )}
          <div className="row">
            <button type="button" className="btn btn-small" onClick={() => setOpen(open === b.id ? null : b.id)}>{open === b.id ? 'Hide plans' : 'Show plans'}</button>
            <button type="button" className="btn btn-small" onClick={() => setDrill(b.structure)}>Drill</button>
          </div>
        </Card>
      ))}
    </>
  );
}

function Chaos() {
  const s = useServices();
  const list = useAsync(() => s.training.middlegame.list('CHAOS'), []);
  const { start, error, busy } = useStartGame();
  return (
    <Card title="Chaos & material-imbalance arena">
      <p className="small">Unusual material balances (engine-verified starting positions). Tournament rules: no feedback until the game ends.</p>
      {list.loading && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.length === 0 && <p className="muted">No imbalance positions installed.</p>}
      {list.data?.map((p) => (
        <button key={p.id} type="button" className="btn btn-block" disabled={busy}
          onClick={() => void start({ mode: 'CHAOS', engineProfile: 'LADDER_CLUB_PLUS', playerColor: p.playerColor, timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' }, startingFen: p.solveFen ?? p.fen })}>
          {p.title}
        </button>
      ))}
      <ErrorNote error={error} />
    </Card>
  );
}

function Weekly() {
  const s = useServices();
  const a = useAsync(() => s.training.middlegame.weeklyAssessment(), []);
  const [running, setRunning] = useState(false);
  if (running) return <ExerciseRunner kind="ASSESSMENT" assessment />;
  return (
    <Card title="Weekly middlegame check">
      <p className="small">One exercise per pillar near your level. The result feeds next week&apos;s plan: a weak week keeps extra middlegame time in it.</p>
      {a.data && (
        <p className="small">Last 7 days: {a.data.attempts} exercises · pass rate {a.data.passRate === null ? '—' : `${Math.round(a.data.passRate * 100)}%`}
          {a.data.weakestPillar && <> · weakest: {a.data.weakestPillar.replace(/_/g, ' ').toLowerCase()}</>}{a.data.needsWork && <> · <strong>extra middlegame work planned</strong></>}</p>
      )}
      <ErrorNote error={a.error} />
      <button type="button" className="btn btn-primary" onClick={() => setRunning(true)}>Start this week&apos;s check</button>
    </Card>
  );
}
