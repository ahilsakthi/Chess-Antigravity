// Tactics: rated ladder (FR-TAC-01), Woodpecker cycles & cooldown (FR-TAC-03), Mistake Journal (FR-COACH-04/05, FR-TAC-06),
// 15-minute warm-up (FR-TAC-05), permanent failed set.
import { useState } from 'react';
import { errorText, useAsync, useNow, usePuzzlePack } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { DrillBoard } from '../../components/board/DrillBoard';
import { Card, ErrorNote, Loading, Screen, Stat, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';
import { PuzzlePackBanner } from '../../components/common/PuzzlePackBanner';

type Tab = 'ladder' | 'warmup' | 'woodpecker' | 'journal' | 'failed';

export function TacticsScreen() {
  const [tab, setTab] = useState<Tab>('ladder');
  const pack = usePuzzlePack();
  // While the first-run import runs the puzzle sections have nothing to show yet; the banner explains why (C-3).
  const needsPuzzles = tab !== 'journal';
  const preparing = pack.status === 'IMPORTING';
  return (
    <Screen title="Tactics" subtitle="Puzzles, Woodpecker rounds and your own past mistakes.">
      <Tabs<Tab> label="Tactics sections" value={tab} onChange={setTab} tabs={[
        { id: 'ladder', label: 'Ladder' }, { id: 'warmup', label: 'Warm-up' }, { id: 'woodpecker', label: 'Woodpecker' },
        { id: 'journal', label: 'Mistake Journal' }, { id: 'failed', label: 'Failed set' },
      ]} />
      {needsPuzzles && <PuzzlePackBanner />}
      {!(needsPuzzles && preparing) && (
        <>
          {tab === 'ladder' && <PuzzleRunner key={pack.status} mode="LADDER" noPack={pack.status === 'NO_PACK'} />}
          {tab === 'warmup' && <WarmUp key={pack.status} noPack={pack.status === 'NO_PACK'} />}
          {tab === 'woodpecker' && <Woodpecker />}
          {tab === 'journal' && <Journal />}
          {tab === 'failed' && <PuzzleRunner key={pack.status} mode="FAILED" noPack={pack.status === 'NO_PACK'} />}
        </>
      )}
    </Screen>
  );
}

function PuzzleRunner({ mode, noPack = false }: { mode: 'LADDER' | 'WARMUP' | 'FAILED'; noPack?: boolean }) {
  const s = useServices();
  const [n, setN] = useState(0);
  const pz = useAsync(() => s.training.tactics.nextPuzzle(mode), [mode, n]);
  const rating = useAsync(() => s.training.tactics.rating(), []);
  const [t0, setT0] = useState(() => Date.now());
  if (pz.loading) return <Loading />;
  if (!pz.data) return pz.error ? <ErrorNote error={pz.error} /> : <p className="muted">{mode === 'FAILED' ? 'No failed puzzles — nice.' : noPack ? 'No puzzle pack in this build (see the note above).' : 'No puzzles available.'}</p>;
  const p = pz.data;
  return (
    <DrillBoard key={p.id + n} fen={p.fen} playerColor={p.playerColor}
      header={<p className="small muted">Rating {p.rating} · your rating {rating.data ?? '—'} · {p.playerColor === 'WHITE' ? 'White' : 'Black'} to move
        {p.moves && p.moves > 1 ? ` · ${p.moves}-move combination (replies are played for you)` : ''} · themes: {p.themes.join(', ')}
        {p.blind && <> · <strong>Blind submission</strong>: give the whole line; it is graded only at the end.</>}</p>}
      onStep={(line) => s.training.tactics.reply(p.id, line, { silent: !!p.blind })}
      onComplete={async (line) => {
        const r = await s.training.tactics.submit(p.id, line, Date.now() - t0);
        if (r.newRating) rating.setData(r.newRating);
        return { correct: r.correct, text: r.correct ? `Solution: ${r.solutionSan.join(' ')}` : `Solution: ${r.solutionSan.join(' ')}. Added to your failed set.` };
      }}
      onNext={() => { setN(n + 1); setT0(Date.now()); }} nextLabel="Next puzzle" />
  );
}

function WarmUp({ noPack = false }: { noPack?: boolean }) {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const now = useNow(startedAt !== null, 1000);
  if (startedAt === null) {
    return <Card title="Daily 15-minute warm-up"><p>Quick puzzles to wake up your pattern recognition before training.</p><button type="button" className="btn btn-primary" onClick={() => setStartedAt(Date.now())}>Start warm-up</button></Card>;
  }
  const left = Math.max(0, 15 * 60_000 - (now - startedAt));
  if (left === 0) return <Card title="Warm-up done" tone="ok"><p>15 minutes completed.</p></Card>;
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
  const cooling = !!w.cooldownUntil && Date.parse(w.cooldownUntil) > now;
  const act = async (fn: () => Promise<typeof w>) => { setError(null); try { st.setData(await fn()); } catch (e) { setError(errorText(e)); } };
  return (
    <Card title={<Term id="woodpecker">Woodpecker cycles</Term>}>
      <p className="small">The same set every round: 28 → 14 → 7 → 4 → 2 → 1 days. The set is locked once round 1 starts.</p>
      {w.setId ? (
        <>
          <div className="stats"><Stat label="Set size" value={w.size} /><Stat label="Round" value={w.cycle || '—'} /><Stat label="Days this round" value={w.cycle ? w.cycleDays : '—'} /><Stat label="Solved" value={`${w.solved}/${w.size}`} /></div>
          {w.locked && <p className="small muted">🔒 Set locked (cannot change puzzles).</p>}
          {cooling ? (
            <div className="banner banner-warn" role="status">
              <Term id="cooldown">Cooldown</Term> until {new Date(w.cooldownUntil!).toLocaleString()}.
              {w.overrideAllowed && <button type="button" className="btn btn-small" onClick={() => void act(() => s.training.woodpecker.startCycle(true))}>Override (logged)</button>}
            </div>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => void act(() => s.training.woodpecker.startCycle())}>{w.cycle ? `Start round ${w.cycle + 1}` : 'Start round 1'}</button>
          )}
        </>
      ) : (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void act(() => s.training.woodpecker.createSet(size)); }}>
          <label className="field">Set size (300–800)<input type="number" min={300} max={800} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>
          <button type="submit" className="btn btn-primary">Create set</button>
        </form>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}

function Journal() {
  const s = useServices();
  const due = useAsync(() => s.training.journal.due(), []);
  const [i, setI] = useState(0);
  if (due.loading) return <Loading />;
  const items = due.data ?? [];
  const item = items[i];
  if (!item) return <Card title="Mistake Journal" tone="ok"><p>Nothing due. Each past mistake comes back until you solve it 3 times in a row.</p></Card>;
  return (
    <DrillBoard key={item.id + i} fen={item.fen} playerColor={item.playerColor}
      header={<p className="small muted">From your game · {item.phase.toLowerCase()} · {item.theme} · clean solves in a row: {item.streak}/3</p>}
      onAnswer={async (uci) => {
        const r = await s.training.journal.submit(item.id, uci);
        return { correct: r.correct, text: r.graduated ? 'Third clean solve — this mistake is retired!' : r.correct ? `Streak ${r.streak}/3.` : `Best was ${r.bestSan}. Streak reset to 0.` };
      }}
      onNext={() => setI(i + 1)} />
  );
}
