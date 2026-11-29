// Round-7 Fatigue Gauntlet, part 2 (FR-TOUR-02): right after the full classical game comes a 20-minute Only-Move sprint
// (FR-MID-05 exercises, engine-verified: one move holds the position). It measures how well you still find the only move
// when tired. The sprint is a stamina measure, so a miss does NOT end it (the sudden-death Gauntlet in the Middlegame tab
// does); the score is solved / attempted when the 20 minutes run out. The timer is wall-clock and starts when this opens.
import { useEffect, useRef, useState } from 'react';
import { useAsync, useNow } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { DrillBoard } from '../../components/board/DrillBoard';
import { Card, ErrorNote, Loading } from '../../components/common/ui';

export const SPRINT_MS = 20 * 60_000;

export const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

export function OnlyMoveSprint({ onDone, durationMs = SPRINT_MS }: { onDone(): void; durationMs?: number }) {
  const s = useServices();
  const list = useAsync(() => s.training.middlegame.list('ONLY_MOVE'), []);
  const startedAt = useRef(Date.now());
  const now = useNow(true, 1000);
  const [i, setI] = useState(0);
  const [tally, setTally] = useState({ attempted: 0, correct: 0 });
  const [t0, setT0] = useState(() => Date.now());
  const left = Math.max(0, durationMs - (now - startedAt.current));
  const over = left === 0;
  // The clock starts when the exercises are on screen, not while they load.
  useEffect(() => { if (list.data) startedAt.current = Date.now(); }, [list.data]);

  if (list.loading) return <Loading what="Preparing the sprint" />;
  if (!list.data) return <ErrorNote error={list.error} />;
  const items = list.data;
  if (items.length === 0) return <Card title="Only-Move sprint"><p className="muted">No Only-Move exercises are installed, so the sprint cannot run.</p><button type="button" className="btn" onClick={onDone}>Back to the Arena</button></Card>;
  if (over) {
    return (
      <Card title="Sprint finished" tone="ok">
        <p role="status">You found the only move in <strong>{tally.correct}</strong> of <strong>{tally.attempted}</strong> positions in 20 minutes.</p>
        <p className="small muted">Compare this with your fresh-mind results: a big drop is what a long tournament day does to you.</p>
        <button type="button" className="btn btn-primary" onClick={onDone}>Back to the Arena</button>
      </Card>
    );
  }
  const ex = items[i % items.length]!;
  return (
    <DrillBoard key={`${ex.id}-${i}`} fen={ex.solveFen ?? ex.fen} playerColor={ex.playerColor}
      header={(
        <div>
          <p className="banner" role="timer" aria-label="Sprint time left">Only-Move sprint · {mmss(left)} left · solved {tally.correct} of {tally.attempted}</p>
          <h3>{ex.title}</h3>
          <p className="small">{ex.prompt}</p>
        </div>
      )}
      onAnswer={async (uci) => {
        const r = await s.training.middlegame.submit(ex.id, { uciLine: [uci], timeMs: Date.now() - t0 });
        setTally((t) => ({ attempted: t.attempted + 1, correct: t.correct + (r.correct ? 1 : 0) }));
        const sol = r.solutionSan?.length ? r.solutionSan.join(' ') : r.expectedSan;
        return { correct: r.correct, text: `${r.correct ? '' : `Answer: ${sol}. `}${r.explanation}` };
      }}
      onNext={() => { setI(i + 1); setT0(Date.now()); }} nextLabel={left > 0 ? 'Next position' : 'Finish'} />
  );
}
