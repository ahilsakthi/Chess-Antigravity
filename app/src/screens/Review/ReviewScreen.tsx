// Post-game review: game list → REVIEW board, autopsy cards (each reportable), Root-Cause chain, opening debrief.
import { useState } from 'react';
import { errorText, exportNotice, useAsync, useOnline, type ExportNotice } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import type { GameSummary, ReviewView } from '../../ui/services';
import { IronChessboard } from '../../components/board/IronChessboard';
import { AutopsyCard } from '../../components/coaching/AutopsyCard';
import type { AutopsyOutput } from '../../shared/ports';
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

  if (selected) return <GameReview gameId={selected} onBack={() => { setSelected(null); go('review', params.from ? { from: params.from } : {}); }} />;
  return (
    <Screen title="Game history">
      {list.loading && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.length === 0 && <EmptyState title="No games to look at yet"><p>Play a game and it shows up here, ready to look over.</p></EmptyState>}
      <ul className="list">
        {list.data?.map((g) => (
          <li key={g.id}>
            <button type="button" className="list-item" disabled={g.status !== 'COMPLETED'} onClick={() => setSelected(g.id)}>
              <span><strong>{displayOpponent(g.opponentName)}</strong> · {g.playerColor === 'WHITE' ? 'White' : 'Black'} · {RESULT_FOR(g)}</span>
              <span className="small muted">{g.openingName ?? (g.mode ? g.mode.replace(/_/g, ' ').toLowerCase() : g.source === 'OTB_PGN_UPLOAD' ? 'played away from the app' : 'Lichess game')} · {g.startedAt.slice(0, 10)}{g.status !== 'COMPLETED' ? ' · in progress' : g.analysisStatus !== 'DONE' ? ' · analysing…' : ''}</span>
            </button>
          </li>
        ))}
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
      <p className="muted small review-purpose">Go through your game move by move: see what was fine, what went wrong, and what to play instead next time.</p>
      <WhatCostTheGame review={rv} />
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
      <h2 className="section-title">Move by move</h2>
      {rv.autopsies.length === 0 && <p className="muted">No move in this game was marked wrong. Every move below is fine.</p>}
      <ul className="review-moves" aria-label="Every move of the game">
        {rv.moves.map((m) => {
          const autopsy = rv.autopsies.find((a) => a.moveId === m.id);
          const wrong = !!m.tier;
          return (
            <li key={m.id} className={wrong ? 'rv-move bad' : 'rv-move'}>
              <div className="rv-move-head">
                <strong>{moveLabelAtPly(rv.startingFen, m.ply)} {m.san}</strong>
                <span className={wrong ? 'rv-verdict bad' : 'rv-verdict'}>{wrong ? TIER_WORD[m.tier!] : 'Fine'}</span>
              </div>
              {wrong && autopsy && (
                <>
                  <p className="small rv-better">Better was <strong>{autopsy.output.factSheet.best_move_san}</strong>. It cost you {Math.round(autopsy.output.factSheet.win_prob_drop)}% of your winning chances.</p>
                  <AutopsyCard output={autopsy.output} san={autopsy.san} ply={autopsy.ply} startingFen={rv.startingFen} moveId={autopsy.moveId} onReport={(rep) => s.coach.reportExplanation(rep)} hideHeader />
                </>
              )}
            </li>
          );
        })}
      </ul>
      {reviewOpen && rv.game.status === 'COMPLETED' && (
        <Card title="Finished reviewing?">
          <p className="small">Tick off today's review step once you have been through the moves and explanations.</p>
          <button type="button" className="btn btn-primary" onClick={() => void finish('REVIEW').then(() => plan.reload())}>I have reviewed this game</button>
        </Card>
      )}
    </Screen>
  );
}

/** The template opens with the move's own name ("g6 keeps everything protected"); after "Better was g6." that repeats it. */
function tipWithoutRepeating(o: AutopsyOutput): string {
  const best = o.factSheet.best_move_san;
  const tip = o.rendered.layer4_superior_plan.trim();
  if (best && tip.startsWith(best + ' ')) return 'It ' + tip.slice(best.length + 1);
  return tip;
}

const TIER_WORD: Record<string, string> = { INACCURACY: 'Inaccuracy', MISTAKE: 'Mistake', BLUNDER: 'Blunder' };

/**
 * After a loss, the one move that cost the game and what to play instead. It reads the worst flagged move by the
 * player (biggest drop in winning chances) and stays silent for a win, a draw, or a game with nothing flagged: the card
 * is a claim about this game, so it only shows when the analysis supports it.
 */
function WhatCostTheGame({ review }: { review: ReviewView }) {
  const won = review.game.result === '*' ? null : (review.game.result === '1-0') === (review.game.playerColor === 'WHITE');
  if (won !== false) return null;
  const playerMoves = review.autopsies.filter((a) => review.moves.find((x) => x.id === a.moveId)?.side === review.game.playerColor);
  const worstSide = review.game.playerColor;
  let worst: (typeof playerMoves)[number] | null = null;
  for (const a of playerMoves) if (!worst || a.output.factSheet.win_prob_drop > worst.output.factSheet.win_prob_drop) worst = a;
  if (!worst) return null;
  return (
    <Card title="What cost you this game">
      <p>Your move {fullMoveNumberAtPly(review.startingFen, worst.ply)} as {worstSide === 'WHITE' ? 'White' : 'Black'} was <strong>{worst.san}</strong>. It cost you {Math.round(worst.output.factSheet.win_prob_drop)}% of your winning chances.</p>
      <p><strong>Better was {worst.output.factSheet.best_move_san}.</strong> {tipWithoutRepeating(worst.output)}</p>
    </Card>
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
