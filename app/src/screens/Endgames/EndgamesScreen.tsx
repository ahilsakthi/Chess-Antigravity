// Endgames: curriculum (FR-END-01, offline pre-verified), Syzygy Torture (FR-END-02, needs internet), decomposition (FR-END-03).
import { useState } from 'react';
import { useAsync, useOnline } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import type { EndgamePosition } from '../../ui/services';
import { Card, ErrorNote, Loading, OfflineBanner, Screen, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';

type Tab = 'curriculum' | 'torture' | 'decomposition';
const VERIFIED: Record<EndgamePosition['verification'], string> = { TABLEBASE: 'Tablebase-verified', ENGINE: 'Engine-verified', LITERATURE: 'Literature-verified' };

export function EndgamesScreen() {
  const [tab, setTab] = useState<Tab>('curriculum');
  return (
    <Screen title="Endgames" subtitle="Practise endings against the engine with exact draw rules.">
      <Tabs<Tab> label="Endgame sections" value={tab} onChange={setTab} tabs={[{ id: 'curriculum', label: 'Curriculum' }, { id: 'torture', label: 'Syzygy Torture' }, { id: 'decomposition', label: 'From your games' }]} />
      {tab === 'curriculum' && <Curriculum />}
      {tab === 'torture' && <Torture />}
      {tab === 'decomposition' && <Decomposition />}
    </Screen>
  );
}

function PracticeButton({ p }: { p: EndgamePosition }) {
  const { start, error, busy } = useStartGame();
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => void start({ mode: 'ENDGAME', engineProfile: 'LADDER_HARD_APEX', playerColor: p.playerColor, timeControl: { initialSec: 600, incrementSec: 5, preset: '10+5' }, startingFen: p.fen })}>Practise vs engine</button>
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
      {c.data?.map((p) => (
        <Card key={p.id} title={p.title}>
          <p className="small">{p.goal === 'WIN' ? 'Goal: win' : 'Goal: hold the draw'} · {p.pieces} pieces · <span className="chip-static">{VERIFIED[p.verification]}</span>
            {p.verification === 'TABLEBASE' && <> (<Term id="tablebase" />, works offline)</>}</p>
          <PracticeButton p={p} />
        </Card>
      ))}
    </>
  );
}

function Torture() {
  const s = useServices();
  const online = useOnline();
  const c = useAsync(() => s.training.endgames.curriculum(), []);
  if (c.loading) return <Loading />;
  return (
    <>
      <OfflineBanner online={online} feature="Exact tablebase feedback for new positions" />
      <Card>
        <p className="small">Play perfect-defence endings with exact feedback after each move (win/draw/loss and <Term id="dtz" />).
          Offline, only the pre-verified curriculum positions can be played.</p>
      </Card>
      <ErrorNote error={c.error} />
      {c.data?.map((p) => {
        const available = online || p.verification === 'TABLEBASE';
        return (
          <Card key={p.id} title={p.title}>
            <p className="small">{p.pieces} pieces · {available ? (online ? 'live tablebase' : 'pre-verified (offline)') : 'needs internet'}</p>
            {available ? <PracticeButton p={p} /> : <p className="banner banner-offline" role="status">Needs internet</p>}
          </Card>
        );
      })}
    </>
  );
}

function Decomposition() {
  const s = useServices();
  const d = useAsync(() => s.training.endgames.decompositionNext(), []);
  if (d.loading) return <Loading />;
  if (!d.data) return <p className="muted">No endgames from your repertoire yet.</p>;
  return <Card title={d.data.title}><p className="small">An ending that your openings often lead to.</p><PracticeButton p={d.data} /></Card>;
}
