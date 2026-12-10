// Post-game review: game list → REVIEW board, autopsy cards, Root-Cause chain, opening debrief.
import { useState } from 'react';
import { errorText, exportNotice, useAsync, useOnline, type ExportNotice } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import type { GameSummary } from '../../ui/services';
import { IronChessboard } from '../../components/board/IronChessboard';
import { AutopsyCard } from '../../components/coaching/AutopsyCard';
import { Card, EmptyState, ErrorNote, Loading, OfflineBanner, Screen } from '../../components/common/ui';
import { OtbImportCard } from './OtbImport';
import { displayOpponent } from '../../components/common/names';
import { useStepCompletion } from '../../ui/useStepCompletion';
import { fullMoveNumberAtPly, moveLabelAtPly } from '../../domain/startPosition';

const RESULT_FOR = (g: GameSummary) => g.result === '*' ? (g.status === 'COMPLETED' ? 'no result' : 'in progress') : g.result === '1/2-1/2' ? 'draw' : (g.result === '1-0') === (g.playerColor === 'WHITE') ? 'win' : 'loss';

export function ReviewScreen() {
  const s = useServices();
  const params = useNav((n) => n.params);
  const go = useNav((n) => n.go);
  const [selected, setSelected] = useState<string | null>(params.gameId ?? null);
  const list = useAsync(() => s.gameService.listGames(50), []);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const retry = async (gameId: string) => {
    setRetrying(gameId); setRetryError(null);
    try { await s.gameService.retryAnalysis(gameId); list.reload(); }
    catch (e) { setRetryError(errorText(e)); }
    finally { setRetrying(null); }
  };

  if (selected) return <GameReview gameId={selected} onBack={() => { setSelected(null); go('review', params.from ? { from: params.from } : {}); }} />;
  return (
    <Screen title="Game history">
      {list.loading && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.length === 0 && <EmptyState title="No games to look at yet"><p>Play a game and it shows up here, ready to look over.</p></EmptyState>}
      <ErrorNote error={retryError} />
      <ul className="list">
        {list.data?.map((g) => {
          // A game whose analysis died said "analysing…" forever. It says what happened instead, and offers the retry.
          const analysisFailed = g.status === 'COMPLETED' && g.analysisStatus === 'FAILED';
          const progress = g.status !== 'COMPLETED' ? ' · in progress' : analysisFailed ? " · review didn't finish" : g.analysisStatus !== 'DONE' ? ' · analysing…' : '';
          return (
            <li key={g.id} className="hist-row">
              <button type="button" className="list-item" disabled={g.status !== 'COMPLETED'} onClick={() => setSelected(g.id)}>
                <span><strong>{displayOpponent(g.opponentName)}</strong> · {g.playerColor === 'WHITE' ? 'White' : 'Black'} · {RESULT_FOR(g)}</span>
                <span className="small muted">{g.openingName ?? (g.mode ? g.mode.replace(/_/g, ' ').toLowerCase() : g.source === 'OTB_PGN_UPLOAD' ? 'played away from the app' : 'Lichess game')} · {g.startedAt.slice(0, 10)}{progress}</span>
              </button>
              {analysisFailed && (
                <div className="hist-retry">
                  <button type="button" className="btn btn-small" disabled={retrying === g.id}
                    aria-label={`Try the review again: ${displayOpponent(g.opponentName)}, ${g.startedAt.slice(0, 10)}`}
                    onClick={() => void retry(g.id)}>{retrying === g.id ? 'Trying…' : 'Try again'}</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <details className="options hist-import">
        <summary>Import a game</summary>
        <div className="options-body"><OtbImportCard onImported={list.reload} /></div>
      </details>
    </Screen>
  );
}

function GameReview({ gameId, onBack }: { gameId: string; onBack(): void }) {
  const s = useServices();
  const r = useAsync(() => s.gameService.getReview(gameId), [gameId]);
  const back = <button type="button" className="btn" onClick={onBack}>All games</button>;
  // Plan step "Review your game and mistakes" (PM-08): there is no way to see that someone has read a review, so the
  // player says so. The button shows only while that step is still open today.
  const finish = useStepCompletion();
  const plan = useAsync(() => s.plans.today(), []);
  const reviewOpen = !!plan.data && !plan.data.restDay && plan.data.steps.some((x) => x.kind === 'REVIEW' && !x.done);
  if (r.loading) return <Screen title="Review" actions={back}><Loading /></Screen>;
  if (!r.data) return <Screen title="Review" actions={back}><ErrorNote error={r.error ?? 'Review not available.'} /></Screen>;
  const rv = r.data;
  const lastFen = rv.moves[rv.moves.length - 1]?.fenAfter ?? rv.startingFen;
  return (
    <Screen title="Review" subtitle={`${displayOpponent(rv.game.opponentName)} · ${RESULT_FOR(rv.game)} (${rv.game.result})`} actions={back}>
      <IronChessboard mode="REVIEW" fen={lastFen} orientation={rv.game.playerColor} gameStatus={rv.game.status} review={rv}
        onAnalyse={(fen, ctx) => s.gameService.analysePosition(fen, ctx)} />
      <ShareGame gameId={gameId} />
      {rv.openingDebrief && rv.openingDebrief.exitPly !== null && (
        <Card title="Opening debrief">
          <p>
            The game left your opening set at move {fullMoveNumberAtPly(rv.startingFen, rv.openingDebrief.exitPly)}:{' '}
            {rv.openingDebrief.deviatedBy === 'PLAYER' ? 'you' : 'your opponent'} played <strong>{rv.openingDebrief.playedSan}</strong>
            {rv.openingDebrief.bookSan && <> instead of the move in your set, <strong>{rv.openingDebrief.bookSan}</strong></>}.
          </p>
          {rv.openingDebrief.idea && <p className="small">{rv.openingDebrief.idea}</p>}
        </Card>
      )}
      {rv.rootCauseChains.map((c) => (
        <Card key={c.terminalMoveId} title="Root cause: where it really went wrong">
          <ol className="chain">
            {c.chain.map((l) => (
              <li key={l.moveId} className={l.isRoot ? 'chain-root' : ''}>
                <strong>{moveLabelAtPly(rv.startingFen, l.ply)} {l.san}</strong> — {l.note}
              </li>
            ))}
          </ol>
        </Card>
      ))}
      <h2 className="section-title">Explanations ({rv.autopsies.length})</h2>
      {rv.autopsies.length === 0 && <p className="muted">No slips were found, or the analysis is still running. A slip is a move the engine rates as an inaccuracy (small), a mistake or a blunder (big).</p>}
      {rv.autopsies.map((a) => (
        <AutopsyCard key={a.moveId} output={a.output} san={a.san} ply={a.ply} startingFen={rv.startingFen} moveId={a.moveId} />
      ))}
      {reviewOpen && rv.game.status === 'COMPLETED' && (
        <Card title="Finished reviewing?">
          <p className="small">Tick off today's review step once you have been through the moves and explanations.</p>
          <button type="button" className="btn btn-primary" onClick={() => void finish('REVIEW').then(() => plan.reload())}>I have reviewed this game</button>
        </Card>
      )}
    </Screen>
  );
}

/** FR-LICH-10: export the annotated PGN ([%eval], [%clk], arrows, root-cause notes) or send it to one of your Lichess studies. */
function ShareGame({ gameId }: { gameId: string }) {
  const s = useServices();
  const online = useOnline();
  const [note, setNote] = useState<ExportNotice | null>(null);
  const [study, setStudy] = useState('');
  const [busy, setBusy] = useState(false);
  const studyId = study.trim().replace(/^https?:\/\/lichess\.org\/study\//, '').split(/[/?#]/)[0] ?? '';
  const exportPgn = async () => {
    setBusy(true);
    try { const r = await s.files.exportGamePgn(gameId); setNote(exportNotice(r, `Shared ${r.fileName}`)); } catch (e) { setNote({ tone: 'error', text: errorText(e) }); } finally { setBusy(false); }
  };
  const push = async () => {
    setBusy(true);
    try { await s.lichess.studies.pushGame(gameId, studyId); setNote({ tone: 'ok', text: 'Sent to your Lichess study as a new chapter.' }); } catch (e) { setNote({ tone: 'error', text: errorText(e) }); } finally { setBusy(false); }
  };
  return (
    <Card title="Share this game">
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={() => void exportPgn()}>Save the game as a file</button>
      </div>
      <OfflineBanner online={online} feature="Sending the game to Lichess" />
      <div className="row">
        <label className="field">Lichess study link or code<input value={study} onChange={(e) => setStudy(e.target.value)} placeholder="https://lichess.org/study/…" /></label>
        <button type="button" className="btn" disabled={busy || !online || !studyId} onClick={() => void push()}>Send to Lichess</button>
      </div>
      {note && <p role="status" className={note.tone === 'ok' ? 'ok' : note.tone === 'error' ? 'error' : 'muted'}>{note.text}</p>}
    </Card>
  );
}
