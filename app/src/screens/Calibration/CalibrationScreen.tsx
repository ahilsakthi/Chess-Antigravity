// First-run calibration (FR-PLAY-03, §3.8): device benchmark → assessment games → puzzle test → result + baseline.
import { useState } from 'react';
import { errorText, useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import { useStartGame } from '../../ui/useStartGame';
import type { CalibrationStatus } from '../../ui/services';
import { DrillBoard } from '../../components/board/DrillBoard';
import { Card, ErrorNote, Loading, Screen, Stat } from '../../components/common/ui';
import { PuzzlePackBanner } from '../../components/common/PuzzlePackBanner';

export function CalibrationScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const st = useAsync(() => s.training.calibration.status(), []);
  const { start, error: startErr, busy } = useStartGame();
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [testing, setTesting] = useState(false);
  const set = (c: CalibrationStatus) => st.setData(c);

  if (st.loading && !st.data) return <Screen title="Level check"><Loading /></Screen>;
  const c = st.data;
  if (!c) return <Screen title="Level check"><ErrorNote error={st.error} /></Screen>;
  if (testing) return <PuzzleTest onDone={(c2) => { set(c2); setTesting(false); }} />;

  const runBench = async () => {
    setRunning(true); setError(null);
    try { await s.training.calibration.runBenchmark(); set(await s.training.calibration.status()); } catch (e) { setError(errorText(e)); } finally { setRunning(false); }
  };
  const complete = async () => { try { set(await s.training.calibration.complete()); } catch (e) { setError(errorText(e)); } };
  const gamesDone = c.assessmentGamesPlayed >= c.assessmentGamesRequired;

  return (
    <Screen title="Level check" subtitle={`Starting estimate from your Lichess Rapid rating: ${c.seedRating}.`}>
      <Card title={`1 · Phone speed test ${c.benchmarkDone ? '✓' : ''}`} tone={c.benchmarkDone ? 'ok' : undefined}>
        <p>About 10 seconds.</p>
        <button type="button" className={c.benchmarkDone ? 'btn' : 'btn btn-primary'} disabled={running} onClick={() => void runBench()}>{running ? 'Measuring…' : c.benchmarkDone ? 'Run again' : 'Run speed test'}</button>
      </Card>
      <Card title={`2 · Assessment games (${c.assessmentGamesPlayed}/${c.assessmentGamesRequired}) ${gamesDone ? '✓' : ''}`} tone={gamesDone ? 'ok' : undefined}>
        <p>{c.assessmentGamesRequired} games at 15+10.</p>
        <button type="button" className="btn btn-primary" disabled={!c.benchmarkDone || gamesDone || busy}
          onClick={() => void start({ mode: 'CALIBRATION', engineProfile: 'LADDER_SPARRING_HUMANLIKE', engineStrengthCap: c.seedRating, playerColor: c.assessmentGamesPlayed % 2 ? 'BLACK' : 'WHITE', timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' } })}>
          {gamesDone ? 'All games played' : `Play assessment game ${c.assessmentGamesPlayed + 1}`}
        </button>
        {!c.benchmarkDone && <p className="small muted">Run the speed test first.</p>}
      </Card>
      <Card title={`3 · Puzzle test ${c.puzzleTestDone ? '✓' : ''}`} tone={c.puzzleTestDone ? 'ok' : undefined}>
        <PuzzlePackBanner />
        <button type="button" className="btn btn-primary" disabled={!c.benchmarkDone || !gamesDone || c.puzzleTestDone} onClick={() => setTesting(true)}>{c.puzzleTestDone ? 'Puzzle test done' : 'Start puzzle test'}</button>
        {!c.puzzleTestDone && (!c.benchmarkDone || !gamesDone) && <p className="small muted">Unlocks after the assessment games.</p>}
      </Card>
      <Card title="4 · Result">
        {c.calibratedRating ? (
          <>
            <div className="stats"><Stat label="Working rating" value={c.calibratedRating} /><Stat label="Puzzle rating" value={c.puzzleRating ?? '—'} /></div>
            <p className="small">Your 30-day baseline has started.</p>
            <button type="button" className="btn btn-primary" onClick={() => go('today')}>Back to Today</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-primary" disabled={!c.benchmarkDone || !gamesDone || !c.puzzleTestDone} onClick={() => void complete()}>Finish level check</button>
            {!(c.benchmarkDone && gamesDone && c.puzzleTestDone) && <p className="small muted">Unlocks after the three steps above.</p>}
          </>
        )}
      </Card>
      <ErrorNote error={error ?? startErr} />
    </Screen>
  );
}

function PuzzleTest({ onDone }: { onDone(c: CalibrationStatus): void }) {
  const s = useServices();
  const pz = useAsync(() => s.training.calibration.puzzleTest(), []);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<{ puzzleId: string; uciLine: string[]; timeMs: number }[]>([]);
  const [t0, setT0] = useState(() => Date.now());
  if (!pz.data) return <Screen title="Puzzle test">{pz.loading ? <Loading /> : <><PuzzlePackBanner /><ErrorNote error={pz.error} /></>}</Screen>;
  if (pz.data.length === 0) return <Screen title="Puzzle test"><PuzzlePackBanner /><p className="muted">No puzzles are available yet, so the test cannot start.</p></Screen>;
  const p = pz.data[i];
  const finish = async (all: typeof answers) => onDone(await s.training.calibration.submitPuzzleTest(all));
  if (!p) return <Screen title="Puzzle test"><button type="button" className="btn btn-primary" onClick={() => void finish(answers)}>Submit test</button></Screen>;
  return (
    <Screen title="Puzzle test" subtitle={`Puzzle ${i + 1} of ${pz.data.length} — ${p.playerColor === 'WHITE' ? 'White' : 'Black'} to move. Answers are scored at the end.`}>
      <DrillBoard key={p.id} fen={p.fen} playerColor={p.playerColor}
        onStep={(line) => s.training.tactics.reply(p.id, line, { silent: true })}
        onComplete={async (line) => { setAnswers((a) => [...a, { puzzleId: p.id, uciLine: line, timeMs: Date.now() - t0 }]); return { correct: null, text: 'Your answer is recorded.' }; }}
        onNext={() => { setI(i + 1); setT0(Date.now()); }} nextLabel={i + 1 < pz.data.length ? 'Next puzzle' : 'Finish'} />
    </Screen>
  );
}
