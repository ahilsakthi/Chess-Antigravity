// Endgames: curriculum (FR-END-01, offline, honestly labelled), Syzygy Torture (FR-END-02: live online, pre-verified
// offline), decomposition drills from your own games (FR-END-03), practical sparring metrics (FR-END-04).
import { useState } from 'react';
import { useAsync, useOnline } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { EndgamePosition } from '../../ui/services';
import { Card, ErrorNote, Loading, OfflineBanner, Screen, Stat, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';

type Tab = 'curriculum' | 'torture' | 'decomposition' | 'sparring';
const VERIFIED: Record<EndgamePosition['verification'], string> = { TABLEBASE: 'Tablebase-verified', ENGINE: 'Engine/literature-verified', LITERATURE: 'Engine/literature-verified' };

export function EndgamesScreen() {
  const [tab, setTab] = useState<Tab>('curriculum');
  return (
    <Screen title="Endgames" subtitle="Practise endings against the engine with exact draw rules.">
      <Tabs<Tab> label="Endgame sections" value={tab} onChange={setTab} tabs={[
        { id: 'curriculum', label: 'Curriculum' }, { id: 'torture', label: 'Syzygy Torture' }, { id: 'decomposition', label: 'From your games' }, { id: 'sparring', label: 'Your results' },
      ]} />
      {tab === 'curriculum' && <Curriculum />}
      {tab === 'torture' && <Torture />}
      {tab === 'decomposition' && <Decomposition />}
      {tab === 'sparring' && <Sparring />}
    </Screen>
  );
}

function PracticeButton({ p, label = 'Practise vs engine' }: { p: EndgamePosition; label?: string }) {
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
      {c.data?.length === 0 && <p className="muted">No endgame lessons are installed.</p>}
      {c.data?.map((p) => (
        <Card key={p.id} title={p.title}>
          <p className="small">{p.goal === 'WIN' ? 'Goal: win' : 'Goal: hold the draw'} · {p.pieces} pieces · <span className="chip-static">{VERIFIED[p.verification]}</span>
            {p.verification === 'TABLEBASE' && <> (<Term id="tablebase" />, works offline)</>}</p>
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
      <OfflineBanner online={online} feature="Exact tablebase feedback for new positions" />
      <Card>
        <p className="small">Play perfect-defence endings with exact feedback after each move (win/draw/loss and <Term id="dtz" />).
          Offline, only positions with a stored tablebase result can be played.</p>
      </Card>
      <ErrorNote error={t.error} />
      {t.data && t.data.positions.filter((p) => p.available).length === 0 && <p className="muted">No pre-verified positions are stored yet — connect to the internet to use Syzygy Torture.</p>}
      {t.data?.positions.map((p) => (
        <Card key={p.id} title={p.title}>
          <p className="small">{p.pieces} pieces · {p.available ? (t.data!.online ? 'live tablebase' : 'pre-verified (offline)') : 'needs internet'}</p>
          {p.available ? <PracticeButton p={p} label="Start torture" /> : <p className="banner banner-offline" role="status">{p.reason ?? 'Needs internet'}</p>}
        </Card>
      ))}
    </>
  );
}

function Decomposition() {
  const s = useServices();
  const d = useAsync(() => s.training.endgames.decompositionNext(), []);
  if (d.loading) return <Loading />;
  if (!d.data) return <p className="muted">No endgames from your games yet. Play or import games: endings you reach become step-by-step drills.</p>;
  const st = d.data.step;
  return (
    <Card title={d.data.title}>
      <p className="small">{d.data.goal === 'WIN' ? 'Goal: convert' : 'Goal: hold'} · {d.data.pieces} pieces{st ? ` · step ${st.index + 1} of ${st.total}` : ''}</p>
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
    <Card title="Practical endgame sparring">
      <div className="stats">
        <Stat label="Games" value={m.data.games} /><Stat label="Wins converted" value={pct(m.data.conversionRate)} />
        <Stat label="Moves to convert" value={m.data.avgConversionMoves ?? '—'} /><Stat label="Draws held" value={pct(m.data.fortressRate)} />
      </div>
      <p className="small">50-move rule: {m.data.fiftyMoveIncidents} winning position(s) drifted towards the 50-move draw · {m.data.fiftyMoveClaims} correct 50-move claim(s) when defending.</p>
    </Card>
  );
}
