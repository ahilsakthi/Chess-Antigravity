// Tactics: rated ladder (FR-TAC-01), Woodpecker cycles & cooldown (FR-TAC-03), Mistake Journal (FR-COACH-04/05, FR-TAC-06),
// 15-minute warm-up (FR-TAC-05), permanent failed set.
import { useEffect, useState } from 'react';
import { errorText, useAsync, useNow, usePuzzlePack } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { DrillBoard, scoreLine } from '../../components/board/DrillBoard';
import { Card, EmptyState, ErrorNote, Loading, Screen, Stat, Tabs } from '../../components/common/ui';
import { useNav } from '../../ui/stores';
import { PuzzlePackBanner } from '../../components/common/PuzzlePackBanner';
import { FINISH_RULES, useItemCounter } from '../../ui/useStepCompletion';

type Tab = 'ladder' | 'warmup' | 'woodpecker' | 'journal' | 'failed';

export function TacticsScreen() {
  const initial = useNav((n) => n.params.tab) as Tab | undefined;
  const [tab, setTab] = useState<Tab>(initial ?? 'ladder');
  const pack = usePuzzlePack();
  // While the first-run import runs the puzzle sections have nothing to show yet; the banner explains why (C-3).
  const needsPuzzles = tab !== 'journal';
  const preparing = pack.status === 'IMPORTING';
  return (
    <Screen title="Puzzles">
      <Tabs<Tab> label="Tactics sections" value={tab} onChange={setTab} tabs={[
        { id: 'ladder', label: 'Solve' }, { id: 'warmup', label: 'Warm-up' }, { id: 'woodpecker', label: 'Repeat rounds' },
        { id: 'journal', label: 'My mistakes' }, { id: 'failed', label: 'Missed puzzles' },
      ]} />
      {needsPuzzles && <PuzzlePackBanner />}
      {!(needsPuzzles && preparing) && (
        <>
          {tab === 'ladder' && <PuzzleRunner key={pack.status} mode="LADDER" noPack={pack.status === 'NO_PACK'} />}
          {tab === 'warmup' && <WarmUp key={pack.status} noPack={pack.status === 'NO_PACK'} />}
          {tab === 'woodpecker' && <Woodpecker />}
          {tab === 'journal' && <Journal />}
          {tab === 'failed' && <PuzzleRunner key={pack.status} mode="FAILED" noPack={pack.status === 'NO_PACK'} onGoSolve={() => setTab('ladder')} />}
        </>
      )}
    </Screen>
  );
}

function PuzzleRunner({ mode, noPack = false, onSubmitted, onEmpty, onGoSolve }: { mode: 'LADDER' | 'WARMUP' | 'FAILED' | 'ROUND'; noPack?: boolean; onSubmitted?(): void; onEmpty?(): void; onGoSolve?(): void }) {
  const s = useServices();
  const [n, setN] = useState(0);
  const pz = useAsync(() => s.training.tactics.nextPuzzle(mode), [mode, n]);
  const rating = useAsync(() => s.training.tactics.rating(), []);
  const [t0, setT0] = useState(() => Date.now());
  const [wrong, setWrong] = useState(0);
  // Plan steps (PM-08): five answered warm-up puzzles finish the warm-up; ten answered puzzles finish a Tactics focus step.
  const warm = mode === 'WARMUP';
  const answered = useItemCounter(warm ? FINISH_RULES.warmupPuzzles : FINISH_RULES.tacticsItems, warm ? 'WARMUP' : 'FOCUS', warm ? {} : { target: 'tactics' });
  // A finished Repeat-rounds cycle has no next puzzle: tell the parent so it can show the cooldown / next round.
  useEffect(() => { if (!pz.loading && !pz.data && !pz.error && mode === 'ROUND') onEmpty?.(); }, [pz.loading, pz.data, pz.error, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  if (pz.loading) return <Loading />;
  if (!pz.data) return pz.error ? <ErrorNote error={pz.error} /> : (
    <EmptyState title={mode === 'FAILED' ? 'Nothing to redo yet' : noPack ? 'Puzzles are not ready' : 'No puzzles yet'}>
      <p>{mode === 'FAILED' ? 'Puzzles missed in a game or a lesson land here, ready to try again.'
        : noPack ? 'Download the puzzle pack to start. It only takes a moment.'
        : 'Try again in a moment.'}</p>
      {onGoSolve && <button type="button" className="btn btn-primary" onClick={onGoSolve}>Solve a puzzle</button>}
    </EmptyState>
  );
  const p = pz.data;
  const mate = p.themes.some((t) => /mate/i.test(t));
  return (
    <DrillBoard key={p.id + n} fen={p.fen} playerColor={p.playerColor}
      header={<>
        <p className="puzzle-task">{p.playerColor === 'WHITE' ? 'You are White.' : 'You are Black.'}{' '}
          {p.moves && p.moves > 1 ? `Find ${p.moves} moves. The replies play themselves.` : mate ? `Mate them in ${p.moves ?? 1} move.` : 'Find the best move.'}</p>
        <p className="small muted puzzle-meta">Puzzle {p.rating} · you are {rating.data ?? '—'}</p>
        {p.blind && <p className="small muted">No board to help. Type the whole line. It is marked at the end.</p>}
      </>}
      guidance={<><p className="guidance-watch">{mate ? 'Their king has nowhere to run. Look along the back row.' : 'Look for a check, a capture, or a threat.'}</p>
        <p className="guidance-watch">Stuck? The answer comes up after two tries.</p></>}
      onStep={(line) => s.training.tactics.reply(p.id, line, { silent: !!p.blind })}
      onComplete={async (line) => {
        const r = await s.training.tactics.submit(p.id, line, Date.now() - t0);
        if (r.newRating) rating.setData(r.newRating);
        answered();
        const score = scoreLine(p.fen, r.solutionSan);
        if (r.correct) return { correct: true, text: `Yes. ${r.solutionSan[0]} ${mate ? 'is mate' : 'is the move'}.` };
        const seen = wrong; setWrong((w) => w + 1);
        return { correct: false, text: seen >= 1 ? `Not that one. The answer is ${score}.` : 'Not that one. Try again.' };
      }}
      onNext={() => { setN(n + 1); setT0(Date.now()); setWrong(0); onSubmitted?.(); }} nextLabel="Next puzzle" />
  );
}

function WarmUp({ noPack = false }: { noPack?: boolean }) {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const now = useNow(startedAt !== null, 1000);
  if (startedAt === null) {
    return <Card title="15-minute warm-up"><button type="button" className="btn btn-primary" onClick={() => setStartedAt(Date.now())}>Start warm-up</button></Card>;
  }
  const left = Math.max(0, 15 * 60_000 - (now - startedAt));
  if (left === 0) return <Card title="Warm-up done" tone="ok"><p>15 minutes completed.</p><button type="button" className="btn" onClick={() => setStartedAt(Date.now())}>Start another warm-up</button></Card>;
  return <><p className="small muted" role="timer">{Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, '0')} left</p><PuzzleRunner mode="WARMUP" noPack={noPack} /></>;
}

function Woodpecker() {
  const s = useServices();
  const st = useAsync(() => s.training.woodpecker.state(), []);
  const [size, setSize] = useState(400);
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  if (!st.data) return st.loading ? <Loading /> : <ErrorNote error={st.error} />;
  const w = st.data;
  const cooling = w.status !== 'ACTIVE' && !!w.cooldownUntil && Date.parse(w.cooldownUntil) > now;
  const act = async (fn: () => Promise<typeof w>) => { setError(null); try { st.setData(await fn()); } catch (e) { setError(errorText(e)); } };
  return (
    <Card title="Repeat rounds">
      <p className="small">The same set of puzzles comes back again and again, with longer gaps each time: 28, 14, 7, 4, 2 and 1 day. That is what makes the patterns stick.</p>
      {w.setId ? (
        <>
          <div className="stats"><Stat label="Set size" value={w.size} /><Stat label="Round" value={w.cycle || '—'} /><Stat label="Days this round" value={w.cycle ? w.cycleDays : '—'} /><Stat label="Solved" value={`${w.solved}/${w.size}`} /></div>
          {w.locked && <p className="small muted">🔒 This set is locked: the puzzles cannot be changed once a round has started.</p>}
          {w.status === 'ACTIVE' && w.locked ? (
            <>
              <p className="small muted">Round {w.cycle}: {w.attempted ?? 0} of {w.size} puzzles tried. A puzzle you miss goes to Missed puzzles.</p>
              <PuzzleRunner mode="ROUND" onSubmitted={() => { void s.training.woodpecker.state().then(st.setData, () => undefined); }} onEmpty={() => st.reload()} />
            </>
          ) : cooling ? (
            <div className="banner banner-warn" role="status">
              Next round opens {new Date(w.cooldownUntil!).toLocaleString()}.
              {w.overrideAllowed && <button type="button" className="btn btn-small" onClick={() => void act(() => s.training.woodpecker.startCycle(true))}>Start anyway (it gets logged)</button>}
            </div>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => void act(() => s.training.woodpecker.startCycle())}>{w.cycle ? `Start round ${w.cycle + 1}` : 'Start round 1'}</button>
          )}
        </>
      ) : (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void act(() => s.training.woodpecker.createSet(size)); }}>
          <label className="field">How many puzzles (300–800)<input type="number" min={300} max={800} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>
          <button type="submit" className="btn btn-primary">Create set</button>
        </form>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}

function journalProgress(streak: number): string {
  if (streak <= 0) return 'None right yet.';
  if (streak === 1) return 'One right so far.';
  return 'Two right so far, one more to go.';
}

function Journal() {
  const s = useServices();
  const due = useAsync(() => s.training.journal.due(), []);
  const [i, setI] = useState(0);
  if (due.loading) return <Loading />;
  const items = due.data ?? [];
  const item = items[i];
  if (!item) return <Card title="My mistakes" tone="ok"><p>Nothing to redo today.</p></Card>;
  // The phase and the tag are often the same word: say it once. The clearing rule lives in the strip under the board.
  const phase = item.phase.toLowerCase();
  const theme = item.theme.trim().toLowerCase();
  const origin = theme && theme !== phase ? `From your game: ${phase}, ${theme}.` : `From your game: ${phase}.`;
  return (
    <DrillBoard key={item.id + i} fen={item.fen} playerColor={item.playerColor}
      header={<p className="small muted">{origin}</p>}
      guidance={<><p className="guidance-state">Get it right 3 times in a row and it stops coming back.</p>
        <p className="guidance-watch">{journalProgress(item.streak)}</p></>}
      onAnswer={async (uci) => {
        const r = await s.training.journal.submit(item.id, uci);
        return { correct: r.correct, text: r.graduated ? 'Three in a row. This one will not come back.' : r.correct ? `That is ${r.streak} in a row. ${r.streak === 1 ? 'Two more' : 'One more'} and it is gone.` : `The move was ${r.bestSan}. The count starts again: three in a row is what clears it.` };
      }}
      onNext={() => setI(i + 1)} />
  );
}
