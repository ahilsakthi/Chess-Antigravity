// Endgames: curriculum (FR-END-01, offline, honestly labelled), Syzygy Torture (FR-END-02: live online, pre-verified
// offline), decomposition drills from your own games (FR-END-03), practical sparring metrics (FR-END-04).
import { useState } from 'react';
import { useAsync, useOnline } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { EndgamePosition } from '../../ui/services';
import { Card, EmptyState, ErrorNote, Loading, OfflineBanner, Screen, Stat, Tabs } from '../../components/common/ui';
import { useNav } from '../../ui/stores';

type Tab = 'curriculum' | 'torture' | 'decomposition' | 'sparring';
// Plain chip words: a tablebase result is exact, anything else was checked by the engine.
const VERIFIED: Record<EndgamePosition['verification'], string> = { TABLEBASE: 'Exact', ENGINE: 'Checked', LITERATURE: 'Checked' };

export function EndgamesScreen() {
  const initial = useNav((n) => n.params.tab) as Tab | undefined;
  const [tab, setTab] = useState<Tab>(initial ?? 'curriculum');
  return (
    <Screen title="Endgames">
      <Tabs<Tab> label="Endgame sections" value={tab} onChange={setTab} tabs={[
        { id: 'curriculum', label: 'Lessons' }, { id: 'torture', label: 'Perfect play' }, { id: 'decomposition', label: 'From your games' }, { id: 'sparring', label: 'Your results' },
      ]} />
      {tab === 'curriculum' && <Curriculum />}
      {tab === 'torture' && <Torture />}
      {tab === 'decomposition' && <Decomposition />}
      {tab === 'sparring' && <Sparring />}
    </Screen>
  );
}

function PracticeButton({ p, label = 'Practise' }: { p: EndgamePosition; label?: string }) {
  const { start, error, busy } = useStartGame();
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => void start({ mode: 'ENDGAME', engineProfile: 'LADDER_HARD_APEX', playerColor: p.playerColor, timeControl: { initialSec: 600, incrementSec: 5, preset: '10+5' }, startingFen: p.fen })}>{label}</button>
      <ErrorNote error={error} />
    </>
  );
}

function Curriculum() {
  const s = useServices();
  const c = useAsync(() => s.training.endgames.curriculum(), []);
  if (c.loading) return <Loading />;
  return (
    <>
      <ErrorNote error={c.error} />
      <p className="small muted">Exact means the best move in every position here is known for certain, from the tablebase (a computer table of perfect play in positions with few pieces). Checked means the engine checked it.</p>
      {c.data?.length === 0 && <EmptyState title="No lessons yet"><p>The endgame lessons come with the app's lesson pack. Open Puzzles and download it, then come back.</p></EmptyState>}
      {c.data?.map((p) => (
        <Card key={p.id} title={p.title}>
          <p className="small">{p.goal === 'WIN' ? 'Goal: win' : 'Goal: hold the draw'} · {p.pieces} pieces · <span className="chip-static">{VERIFIED[p.verification]}</span>
</p>
          {p.explanation && <p className="small">{p.explanation}</p>}
          <PracticeButton p={p} />
        </Card>
      ))}
    </>
  );
}

function Torture() {
  const s = useServices();
  const online = useOnline();
  const t = useAsync(() => s.training.endgames.torture(), [online]);
  if (t.loading) return <Loading />;
  return (
    <>
      <OfflineBanner online={online} feature="Exact feedback for positions you have not played before" />
      <ErrorNote error={t.error} />
      {t.data && t.data.positions.filter((p) => p.available).length === 0 && <p className="muted">These positions need internet the first time.</p>}
      {t.data?.positions.map((p) => (
        <Card key={p.id} title={p.title}>
          <p className="small">{p.pieces} pieces · {p.available ? (t.data!.online ? 'checked now' : 'checked earlier, works offline') : 'needs internet'}</p>
          {p.available ? <PracticeButton p={p} label="Practise" /> : <p className="banner banner-offline" role="status">{p.reason ?? 'Needs internet'}</p>}
        </Card>
      ))}
    </>
  );
}

function Decomposition() {
  const s = useServices();
  const d = useAsync(() => s.training.endgames.decompositionNext(), []);
  if (d.loading) return <Loading />;
  if (!d.data) return <EmptyState title="Nothing from your own games yet"><p>When a game of yours reaches an endgame, it lands here so you can practise it.</p></EmptyState>;
  const st = d.data.step;
  return (
    <Card title={d.data.title}>
      <p className="small">{d.data.goal === 'WIN' ? 'Goal: win' : 'Goal: hold the draw'} · {d.data.pieces} pieces{st ? ` · step ${st.index + 1} of ${st.total}` : ''}</p>
      {d.data.explanation && <p className="small">{d.data.explanation}</p>}
      <PracticeButton p={d.data} />
    </Card>
  );
}

function Sparring() {
  const s = useServices();
  const m = useAsync(() => s.training.endgames.sparring(), []);
  if (m.loading) return <Loading />;
  if (!m.data) return <ErrorNote error={m.error} />;
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
  return (
    <Card title="How you do in endgames">
      <div className="stats">
        <Stat label="Games" value={m.data.games} /><Stat label="Wins finished" value={pct(m.data.conversionRate)} />
        <Stat label="Moves to win" value={m.data.avgConversionMoves ?? '—'} /><Stat label="Draws saved" value={pct(m.data.fortressRate)} />
      </div>
      <p className="small">Fifty-move rule (the game is drawn if fifty moves pass with no capture and no pawn move): {m.data.fiftyMoveIncidents} winning position(s) drifted towards that draw · {m.data.fiftyMoveClaims} correct fifty-move claim(s) when defending.</p>
    </Card>
  );
}
