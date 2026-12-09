// Level check (D-29): optional and short. Speed test (~10 s) + about 18 adaptive puzzles (~15 min). The plan and a provisional
// rating (the player's own Lichess Rapid figure) are available from day one; this only sharpens the estimate. No games are
// played here any more: the first real Sparring games refine the rating (domain/calibration.ts, provisionalRating).
// (The old per-game engine cap `nextAssessmentCap` is therefore not used by this screen: the opponent of every game now comes
// from the adaptive opponent, domain/adaptiveOpponent.ts.)
import { useState } from 'react';
import { errorText, useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import type { CalibrationStatus } from '../../ui/services';
import { DrillBoard } from '../../components/board/DrillBoard';
import { Card, ErrorNote, Loading, Screen, Stat } from '../../components/common/ui';
import { PuzzlePackBanner } from '../../components/common/PuzzlePackBanner';

export function CalibrationScreen() {
  const s = useServices();
  const go = useNav((n) => n.go);
  const from = useNav((n) => n.params.from);
  const st = useAsync(() => s.training.calibration.status(), []);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [testing, setTesting] = useState(false);
  const set = (c: CalibrationStatus) => st.setData(c);

  if (st.loading && !st.data) return <Screen title="Level check"><Loading /></Screen>;
  const c = st.data;
  if (!c) return <Screen title="Level check"><ErrorNote error={st.error} /></Screen>;
  if (testing) return <PuzzleTest onDone={(c2) => { set(c2); setTesting(false); }} onCancel={() => setTesting(false)} />;

  const runBench = async () => {
    setRunning(true); setError(null);
    try { await s.training.calibration.runBenchmark(); set(await s.training.calibration.status()); } catch (e) { setError(errorText(e)); } finally { setRunning(false); }
  };

  return (
    <Screen title="Level check" subtitle={`Optional. Until then your rating is ${c.rating} (provisional), from your Lichess Rapid rating.`}>
      <Card title={`1 · Phone speed test ${c.benchmarkDone ? '✓' : ''}`} tone={c.benchmarkDone ? 'ok' : undefined}>
        <p>About 10 seconds.</p>
        <button type="button" className={c.benchmarkDone ? 'btn' : 'btn btn-primary'} disabled={running} onClick={() => void runBench()}>{running ? 'Measuring…' : c.benchmarkDone ? 'Run again' : 'Run speed test'}</button>
      </Card>
      <Card title={`2 · Puzzles ${c.levelCheckDone ? '✓' : ''}`} tone={c.levelCheckDone ? 'ok' : undefined}>
        <p>About 18 puzzles, about 15 minutes.</p>
        <PuzzlePackBanner />
        <button type="button" className={c.levelCheckDone ? 'btn' : 'btn btn-primary'} disabled={!c.benchmarkDone} onClick={() => setTesting(true)}>{c.levelCheckDone ? 'Do the puzzles again' : 'Start puzzles'}</button>
        {!c.benchmarkDone && <p className="small muted">Run the speed test first.</p>}
      </Card>
      <Card title="Your rating">
        <div className="stats"><Stat label={c.provisional ? 'Rating (provisional)' : 'Rating'} value={c.provisional ? `${c.rating} ±` : c.rating} /><Stat label="Puzzle rating" value={c.puzzleRating ?? '—'} /></div>
        <p className="small muted">{c.provisional ? `It settles after ${c.assessmentGamesRequired} games in Play: ${Math.min(c.assessmentGamesPlayed, c.assessmentGamesRequired)} of ${c.assessmentGamesRequired} so far.` : 'Settled by your first games.'}</p>
        <button type="button" className="btn btn-primary" onClick={() => go(from === 'today' ? 'today' : 'progress')}>{from === 'today' ? 'Back to Today' : 'Back to Progress'}</button>
      </Card>
      <ErrorNote error={error} />
    </Screen>
  );
}

function PuzzleTest({ onDone, onCancel }: { onDone(c: CalibrationStatus): void; onCancel(): void }) {
  const s = useServices();
  const pz = useAsync(() => s.training.calibration.puzzleTest(), []);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<{ puzzleId: string; uciLine: string[]; timeMs: number }[]>([]);
  const [t0, setT0] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!pz.data) return <Screen title="Puzzles">{pz.loading ? <Loading /> : <><PuzzlePackBanner /><ErrorNote error={pz.error} /><button type="button" className="btn" onClick={onCancel}>Back</button></>}</Screen>;
  if (pz.data.length === 0) return <Screen title="Puzzles"><PuzzlePackBanner /><p className="muted">No puzzles are available yet, so the level check cannot start.</p><button type="button" className="btn" onClick={onCancel}>Back</button></Screen>;
  const p = pz.data[i];
  // Submitting also completes the level check: there is no separate "Finish" step any more.
  const finish = async (all: typeof answers) => {
    setSaving(true); setError(null);
    try { await s.training.calibration.submitPuzzleTest(all); onDone(await s.training.calibration.complete()); }
    catch (e) { setError(errorText(e)); setSaving(false); }
  };
  if (!p) return <Screen title="Puzzles"><button type="button" className="btn btn-primary" disabled={saving} onClick={() => void finish(answers)}>{saving ? 'Saving…' : 'See my result'}</button><ErrorNote error={error} /></Screen>;
  return (
    <Screen title="Puzzles" subtitle={`Puzzle ${i + 1} of ${pz.data.length} — ${p.playerColor === 'WHITE' ? 'White' : 'Black'} to move. Answers are scored at the end.`}>
      <DrillBoard key={p.id} fen={p.fen} playerColor={p.playerColor}
        onStep={(line) => s.training.tactics.reply(p.id, line, { silent: true })}
        onComplete={async (line) => { setAnswers((a) => [...a, { puzzleId: p.id, uciLine: line, timeMs: Date.now() - t0 }]); return { correct: null, text: 'Your answer is recorded.' }; }}
        onNext={() => { setI(i + 1); setT0(Date.now()); }} nextLabel={i + 1 < pz.data.length ? 'Next puzzle' : 'Finish'} />
    </Screen>
  );
}
