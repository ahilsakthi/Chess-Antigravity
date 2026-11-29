// Opening Warfare Lab: arsenals ×4 per colour (FR-OPEN-01), SRS session (FR-OPEN-04), debrief & line-test (FR-OPEN-06),
// Novelty Lab (FR-OPEN-08, online), Scouting (FR-OPEN-09).
import { useEffect, useState } from 'react';
import type { Color } from '../../shared/types';
import { errorText, useAsync, useOnline } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useStartGame } from '../../ui/useStartGame';
import { useNav } from '../../ui/stores';
import type { ArsenalSummary, Coverage, Dossier, NoveltyJobStatus, SrsCard, StudySyncView } from '../../ui/services';
import { DrillBoard } from '../../components/board/DrillBoard';
import { Card, ErrorNote, Loading, OfflineBanner, Screen, Tabs } from '../../components/common/ui';
import { Term } from '../../components/common/Term';

type Tab = 'arsenals' | 'srs' | 'debrief' | 'novelty' | 'scouting';
const ARSENAL_NAME = { CLASSICAL_PRIMARY: 'Main (Classical)', SHARP_MUST_WIN: 'Aggressive (must-win)', BULLETPROOF_SOLID: 'Safe (solid)', SURPRISE_SIDELINE: 'Surprise' } as const;
const COVERAGE_NAME: Record<Coverage, string> = { WHITE_ALL: 'all first moves', BLACK_VS_E4: 'vs 1.e4', BLACK_VS_D4_C4_NF3: 'vs 1.d4 / 1.c4 / 1.Nf3' };

export function OpeningsScreen() {
  const [tab, setTab] = useState<Tab>('arsenals');
  return (
    <Screen title="Openings" subtitle="Your four opening sets per colour, drilled with spaced repetition.">
      <Tabs<Tab> label="Openings sections" value={tab} onChange={setTab} tabs={[
        { id: 'arsenals', label: 'Arsenals' }, { id: 'srs', label: 'Drill' }, { id: 'debrief', label: 'Debrief' },
        { id: 'novelty', label: 'Novelty Lab' }, { id: 'scouting', label: 'Scouting' },
      ]} />
      {tab === 'arsenals' && <Arsenals />}
      {tab === 'srs' && <SrsSessionView />}
      {tab === 'debrief' && <Debrief />}
      {tab === 'novelty' && <NoveltyLab />}
      {tab === 'scouting' && <Scouting />}
    </Screen>
  );
}

function Arsenals() {
  const s = useServices();
  const list = useAsync(() => s.training.repertoire.list(), []);
  if (list.loading) return <Loading />;
  const by = (c: Color) => (list.data ?? []).filter((a) => a.color === c);
  const group = (c: Color) => {
    const types = Object.keys(ARSENAL_NAME) as (keyof typeof ARSENAL_NAME)[];
    return types.map((t) => {
      const items = by(c).filter((a) => a.arsenalType === t);
      return (
        <Card key={`${c}-${t}`} title={ARSENAL_NAME[t]}>
          {items.length === 0 && <p className="muted small">Empty — import a PGN to start.</p>}
          {items.map((a) => <ArsenalRow key={a.id} a={a} />)}
        </Card>
      );
    });
  };
  return (
    <>
      <ErrorNote error={list.error} />
      <h2 className="section-title">White</h2>{group('WHITE')}
      <h2 className="section-title">Black</h2>{group('BLACK')}
      <TrapAlertsCard />
      <StudySync arsenals={list.data ?? []} />
    </>
  );
}

/** FR-OPEN-11 / FR-LICH-08: two-way repertoire ↔ Lichess study sync; conflicts are shown, never overwritten silently. */
function StudySync({ arsenals }: { arsenals: ArsenalSummary[] }) {
  const s = useServices();
  const online = useOnline();
  const [arsenalId, setArsenalId] = useState('');
  const [studyId, setStudyId] = useState('');
  const [view, setView] = useState<StudySyncView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = arsenalId || arsenals[0]?.id || '';
  const run = async (fn: () => Promise<StudySyncView>) => {
    setBusy(true); setError(null);
    try { setView(await fn()); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const study = studyId.trim().replace(/^https?:\/\/lichess\.org\/study\//, '').split(/[/?#]/)[0] ?? '';
  return (
    <Card title="Sync with Lichess study">
      <OfflineBanner online={online} feature="Study sync" />
      <p className="small">Keep an arsenal and one of your Lichess studies in step. If both changed, you choose which to keep.</p>
      {arsenals.length === 0 ? <p className="muted small">Import an arsenal first.</p> : (
        <>
          <label className="field">Arsenal
            <select value={id} onChange={(e) => { setArsenalId(e.target.value); setView(null); }}>
              {arsenals.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.color === 'WHITE' ? 'White' : 'Black'})</option>)}
            </select>
          </label>
          <label className="field">Study link or id<input value={studyId} onChange={(e) => { setStudyId(e.target.value); setView(null); }} placeholder="https://lichess.org/study/abcd1234" /></label>
          <div className="row">
            <button type="button" className="btn" disabled={!online || !study || busy} onClick={() => void run(() => s.lichess.studies.status(id, study))}>Check</button>
            <button type="button" className="btn" disabled={!online || !study || busy || (view !== null && !view.canPush)} onClick={() => void run(() => s.lichess.studies.push(id, study, view?.state === 'CONFLICT' || view?.state === 'REMOTE_AHEAD'))}>
              {view?.state === 'CONFLICT' || view?.state === 'REMOTE_AHEAD' ? 'Push (keep mine)' : 'Push'}</button>
            <button type="button" className="btn" disabled={!online || !study || busy || (view !== null && !view.canPull)} onClick={() => void run(() => s.lichess.studies.pull(id, study, view?.state === 'CONFLICT'))}>
              {view?.state === 'CONFLICT' ? 'Pull (merge Lichess lines)' : 'Pull'}</button>
          </div>
        </>
      )}
      {view && <p className={`small ${view.state === 'CONFLICT' ? 'banner banner-warn' : ''}`} role="status">{view.message}</p>}
      <ErrorNote error={error} />
    </Card>
  );
}

/** FR-OPEN-07: what your opponents threaten / which natural-looking moves are traps, for the lines in your arsenals. */
function TrapAlertsCard() {
  const s = useServices();
  const alerts = useAsync(() => s.training.openings.trapAlerts(), []);
  if (!alerts.data || alerts.data.length === 0) return <ErrorNote error={alerts.error} />;
  return (
    <Card title="Trap & anti-theory alerts">
      <p className="small">Warnings attached to the lines in your arsenals. They also appear before you drill the line.</p>
      <ul className="list">
        {alerts.data.map((a) => (
          <li key={a.nodeId} className="list-static">
            <strong>{a.arsenalName}</strong> · move {a.moveNumber} <code>{a.san}</code>
            <ul className="plain small">{a.alerts.map((t) => <li key={t}>⚠ {t}</li>)}</ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** FR-OPEN-03: model games that belong to a line (shipped GM Solitaire games), shown with the line. */
function ModelGameLinks({ nodeId }: { nodeId: string }) {
  const s = useServices();
  const go = useNav((n) => n.go);
  const games = useAsync(() => s.training.openings.modelGames(nodeId), [nodeId]);
  if (!games.data || games.data.length === 0) return null;
  return (
    <p className="small" aria-label="Model games for this line">
      Model game{games.data.length === 1 ? '' : 's'}: {games.data.map((g) => `${g.gameTitle ?? g.title}${g.moveNumber ? ` (from move ${g.moveNumber})` : ''}`).join('; ')}.{' '}
      <button type="button" className="btn btn-small" onClick={() => go('middlegame')}>Open GM Solitaire</button>
    </p>
  );
}

function ArsenalRow({ a }: { a: ArsenalSummary }) {
  return (
    <div className="arsenal-row">
      <div><strong>{a.name}</strong> <span className="chip-static">{COVERAGE_NAME[a.coverage]}</span></div>
      <div className="small muted">{a.lineCount} lines · retention {a.retentionPct === null ? '—' : `${a.retentionPct}%`} · {a.dueCount} due · v{a.version}</div>
      <div className="meter" aria-label={`Retention ${a.retentionPct ?? 0}%`}><span style={{ width: `${a.retentionPct ?? 0}%` }} /></div>
    </div>
  );
}

function SrsSessionView() {
  const s = useServices();
  const sess = useAsync(() => s.training.srs.buildSession(), []);
  const [queue, setQueue] = useState<SrsCard[] | null>(null);
  const [briefed, setBriefed] = useState<Set<string>>(new Set());
  const [bridge, setBridge] = useState<{ fen: string; color: Color } | null>(null);
  const [requeue, setRequeue] = useState(false);
  const [seq, setSeq] = useState(0);
  const { start } = useStartGame();
  if (sess.loading) return <Loading />;
  if (!sess.data) return <ErrorNote error={sess.error} />;
  const q = queue ?? sess.data.cards;
  const card = q[0];
  if (!card) {
    return (
      <Card title="Session complete" tone="ok">
        <p>All due lines reviewed.</p>
        {bridge && <button type="button" className="btn" onClick={() => void start({ mode: 'BRIDGE', engineProfile: 'LADDER_CLUB_PLUS', playerColor: bridge.color, timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' }, startingFen: bridge.fen })}>Play on from the end of the line (Bridge)</button>}
        <button type="button" className="btn" onClick={() => { setQueue(null); sess.reload(); }}>New session</button>
      </Card>
    );
  }
  if (card.briefing && card.firstTime && !briefed.has(card.nodeId)) {
    return (
      <Card title="Before you drill this line">
        <p>{card.briefing}</p>
        {card.traps && card.traps.length > 0 && (
          <div className="banner banner-warn" role="note" aria-label="Trap alert">
            <strong>Trap alert:</strong>
            <ul className="plain">{card.traps.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        )}
        <button type="button" className="btn btn-primary" onClick={() => setBriefed(new Set([...briefed, card.nodeId]))}>Got it — drill it</button>
      </Card>
    );
  }
  return (
    <DrillBoard key={`${card.nodeId}-${seq}`} fen={card.fen} playerColor={card.playerColor}
      header={<>
        {card.traps && card.traps.length > 0 && (
          <div className="banner banner-warn" role="note" aria-label="Trap alert">
            <strong>Trap alert:</strong>
            <ul className="plain">{card.traps.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        )}
        <ModelGameLinks nodeId={card.nodeId} />
        <p className="small muted">{q.length} left · <Term id="srs" /> · <Term id="shock">surprise sidelines</Term> {sess.data.shockPct}% · move {card.moveNumber}, {card.playerColor === 'WHITE' ? 'White' : 'Black'} to play. No take-backs.</p>
      </>}
      onAnswer={async (uci) => {
        const r = await s.training.srs.review(card.nodeId, uci);
        if (r.offerBridgeFen) setBridge({ fen: r.offerBridgeFen, color: card.playerColor });
        setRequeue(r.requeued);
        return { correct: r.correct, text: r.explanation ?? `Repertoire move: ${r.expectedSan}` };
      }}
      onNext={() => { setQueue(requeue ? [...q.slice(1), { ...card, firstTime: false }] : q.slice(1)); setRequeue(false); setSeq(seq + 1); }} />
  );
}

function Debrief() {
  const s = useServices();
  const d = useAsync(() => s.training.openings.debriefs(), []);
  const lt = useAsync(() => s.training.openings.lineTestOptions(), []);
  const { start, error } = useStartGame();
  return (
    <>
      <Card title="Opening debriefs">
        {d.data?.length === 0 && <p className="muted">No games to debrief yet.</p>}
        <ul className="list">
          {d.data?.map((x) => (
            <li key={x.gameId} className="list-static">
              {x.lineTest && <span className="chip-static">Line test</span>}{' '}
              {x.exitPly === null ? (x.lineTest?.completedLine ? 'Played the whole line correctly.' : 'Stayed in book.') : <>Left the book at move {Math.ceil(x.exitPly / 2)}: {x.deviatedBy === 'PLAYER' ? 'you' : 'opponent'} played <strong>{x.playedSan}</strong>{x.bookSan && <> (book: <strong>{x.bookSan}</strong>)</>}. <span className="small">{x.idea}</span></>}
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Blitz line test">
        <p className="small">Play a repertoire line at speed: the engine follows the line while you do, and the app reports the first deviation.</p>
        {lt.data?.length === 0 && <p className="muted small">Import an arsenal to get lines to test.</p>}
        <ErrorNote error={lt.error} />
        {lt.data?.map((l) => (
          <button key={l.lineId} type="button" className="btn" onClick={() => void start({ mode: 'LINE_TEST', engineProfile: 'LADDER_CLUB_PLUS', playerColor: l.playerColor, timeControl: { initialSec: 180, incrementSec: 2, preset: '3+2' }, startingFen: l.startingFen, lineTestId: l.lineId })}>
            Test: {l.name}
          </button>
        ))}
        <ErrorNote error={error} />
      </Card>
    </>
  );
}

function NoveltyLab() {
  const s = useServices();
  const online = useOnline();
  const [eco, setEco] = useState('C50');
  const [job, setJob] = useState<NoveltyJobStatus>(() => s.training.openings.noveltyStatus());
  const [error, setError] = useState<string | null>(null);
  const running = job.state === 'RUNNING';
  // M-7: the scan runs as a background job; this screen only starts it, shows progress and can cancel it.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setJob(s.training.openings.noveltyStatus()), 1500);
    return () => clearInterval(t);
  }, [running, s]);
  const start = async () => {
    setError(null);
    try { setJob(await s.training.openings.noveltyStart(eco)); } catch (err) { setError(errorText(err)); }
  };
  const res = job.state === 'IDLE' ? null : job.lines;
  return (
    <Card title="Human-Killer Novelty Lab">
      <OfflineBanner online={online} feature="The Novelty Lab" />
      <p className="small">Finds sound lines (within ±0.20) that score over 60% in human games around your level, inside an <Term id="eco" /> family. Runs in the background; you can leave this screen.</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <label className="field">ECO code<input value={eco} onChange={(e) => setEco(e.target.value.toUpperCase())} /></label>
        <button type="submit" className="btn" disabled={!online || running}>{running ? 'Scanning…' : 'Scan'}</button>
        {running && <button type="button" className="btn" onClick={() => { s.training.openings.noveltyCancel(); setJob(s.training.openings.noveltyStatus()); }}>Cancel</button>}
      </form>
      {running && <p className="small muted" role="status">Looked at {job.lookups} positions · {job.found} line{job.found === 1 ? '' : 's'} found so far.</p>}
      {job.state === 'CANCELLED' && <p className="small muted" role="status">Cancelled. Lines found so far are shown below.</p>}
      {job.state === 'DONE' && !job.complete && <p className="small muted" role="status">Stopped at the lookup limit: the lines below come from the most promising part of the family.</p>}
      <ErrorNote error={error ?? (job.state === 'FAILED' ? job.message : null)} />
      {res && !running && (res.length === 0 ? <p className="muted">No lines passed the filters.</p> : (
        <ul className="list">{res.map((l, i) => <li key={i} className="list-static"><code>{l.sanLine.join(' ')}</code> <span className="small">eval {(l.evalCp / 100).toFixed(2)} · scores {l.scorePct}% · {l.games} games</span></li>)}</ul>
      ))}
    </Card>
  );
}

function Scouting() {
  const s = useServices();
  const online = useOnline();
  const [name, setName] = useState('');
  const [user, setUser] = useState('');
  const [pgn, setPgn] = useState('');
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card title="Opponent scouting">
      <p className="small">Lichess username needs internet; a pasted PGN works offline. You get a 30-minute pre-round drill set.</p>
      <form onSubmit={async (e) => {
        e.preventDefault(); setError(null);
        try { setDossier(await s.training.scouting.buildDossier({ opponentName: name || user || 'Opponent', lichessUsername: user || undefined, pgnText: pgn || undefined })); } catch (err) { setError(errorText(err)); }
      }}>
        <label className="field">Opponent name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">Lichess username (online)<input value={user} onChange={(e) => setUser(e.target.value)} disabled={!online} /></label>
        {!online && <OfflineBanner online={online} feature="Username lookup" />}
        <label className="field">…or paste their games (PGN)<textarea rows={3} value={pgn} onChange={(e) => setPgn(e.target.value)} /></label>
        <button type="submit" className="btn btn-primary" disabled={!user && !pgn}>Build dossier</button>
      </form>
      <ErrorNote error={error} />
      {dossier && (
        <div className="card card-ok">
          <h3>{dossier.opponentName}</h3>
          <ul>{dossier.summary.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="small">{dossier.drillCount} drills · about {dossier.minutes} minutes</p>
        </div>
      )}
    </Card>
  );
}
