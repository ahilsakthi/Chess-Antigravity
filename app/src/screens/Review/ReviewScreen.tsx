// Post-game review: game list → REVIEW board, autopsy cards (each reportable), Root-Cause chain, opening debrief.
import { useState } from 'react';
import { useAsync } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import type { GameSummary } from '../../ui/services';
import { IronChessboard } from '../../components/board/IronChessboard';
import { AutopsyCard } from '../../components/coaching/AutopsyCard';
import { Card, ErrorNote, Loading, Screen } from '../../components/common/ui';
import { Term } from '../../components/common/Term';

const RESULT_FOR = (g: GameSummary) => g.result === '*' ? 'in progress' : g.result === '1/2-1/2' ? 'draw' : (g.result === '1-0') === (g.playerColor === 'WHITE') ? 'win' : 'loss';

export function ReviewScreen() {
  const s = useServices();
  const params = useNav((n) => n.params);
  const go = useNav((n) => n.go);
  const [selected, setSelected] = useState<string | null>(params.gameId ?? null);
  const list = useAsync(() => s.gameService.listGames(50), []);

  if (selected) return <GameReview gameId={selected} onBack={() => { setSelected(null); go('review'); }} />;
  return (
    <Screen title="Review" subtitle="Replay finished games freely, with explanations of every flagged move.">
      {list.loading && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.length === 0 && <p className="muted">No games yet. Play one from the Play tab.</p>}
      <ul className="list">
        {list.data?.map((g) => (
          <li key={g.id}>
            <button type="button" className="list-item" disabled={g.status !== 'COMPLETED'} onClick={() => setSelected(g.id)}>
              <span><strong>{g.opponentName}</strong> · {g.playerColor === 'WHITE' ? 'White' : 'Black'} · {RESULT_FOR(g)}</span>
              <span className="small muted">{g.openingName ?? (g.mode ?? (g.source === 'OTB_PGN_UPLOAD' ? 'OTB game' : 'Lichess game')).toLowerCase()} · {g.startedAt.slice(0, 10)}{g.status !== 'COMPLETED' ? ' · review unlocks after the game ends' : g.analysisStatus !== 'DONE' ? ' · analysing…' : ''}</span>
            </button>
          </li>
        ))}
      </ul>
    </Screen>
  );
}

function GameReview({ gameId, onBack }: { gameId: string; onBack(): void }) {
  const s = useServices();
  const r = useAsync(() => s.gameService.getReview(gameId), [gameId]);
  const back = <button type="button" className="btn" onClick={onBack}>All games</button>;
  if (r.loading) return <Screen title="Review" actions={back}><Loading /></Screen>;
  if (!r.data) return <Screen title="Review" actions={back}><ErrorNote error={r.error ?? 'Review not available.'} /></Screen>;
  const rv = r.data;
  const lastFen = rv.moves[rv.moves.length - 1]?.fenAfter ?? rv.startingFen;
  return (
    <Screen title="Review" subtitle={`${rv.game.opponentName} · ${rv.game.result}`} actions={back}>
      <IronChessboard mode="REVIEW" fen={lastFen} orientation={rv.game.playerColor} gameStatus={rv.game.status} review={rv}
        onAnalyse={(fen) => s.gameService.analysePosition(fen)} />
      {rv.openingDebrief && rv.openingDebrief.exitPly !== null && (
        <Card title="Opening debrief">
          <p>
            The game left your repertoire at move {Math.ceil(rv.openingDebrief.exitPly / 2)}:{' '}
            {rv.openingDebrief.deviatedBy === 'PLAYER' ? 'you' : 'your opponent'} played <strong>{rv.openingDebrief.playedSan}</strong>
            {rv.openingDebrief.bookSan && <> instead of the book move <strong>{rv.openingDebrief.bookSan}</strong></>}.
          </p>
          {rv.openingDebrief.idea && <p className="small">{rv.openingDebrief.idea}</p>}
        </Card>
      )}
      {rv.rootCauseChains.map((c) => (
        <Card key={c.terminalMoveId} title="Root cause: where it really went wrong">
          <ol className="chain">
            {c.chain.map((l) => (
              <li key={l.moveId} className={l.isRoot ? 'chain-root' : ''}>
                <strong>{Math.ceil(l.ply / 2)}{l.ply % 2 ? '.' : '…'} {l.san}</strong> — {l.note}
              </li>
            ))}
          </ol>
        </Card>
      ))}
      <h2 className="section-title">Explanations ({rv.autopsies.length})</h2>
      {rv.autopsies.length === 0 && <p className="muted">No <Term id="inaccuracy">inaccuracies</Term>, mistakes or blunders were found — or analysis is still running.</p>}
      {rv.autopsies.map((a) => (
        <AutopsyCard key={a.moveId} output={a.output} san={a.san} ply={a.ply} moveId={a.moveId} onReport={(rep) => s.coach.reportExplanation(rep)} />
      ))}
    </Screen>
  );
}
