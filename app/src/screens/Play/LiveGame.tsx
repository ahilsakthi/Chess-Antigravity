// Live game screen: IronChessboard in LIVE/COACHING mode, clocks, pause overlay (D-17), resign, result.
// Invariant 2: there is no move-reversal control anywhere on this screen.
import { useEffect, useState } from 'react';
import type { ClaimableDraw } from '../../shared/ports';
import { turnOf } from '../../ui/chess';
import { errorText, newClientId, useAppLifecycle, useAsync, useKeepAwake } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav } from '../../ui/stores';
import type { CoachingPause, LiveGameView, TortureFeedbackView } from '../../ui/services';
import { pieceCount } from '../../ui/chess';
import { IronChessboard } from '../../components/board/IronChessboard';
import { Clocks } from '../../components/board/Clocks';
import { PauseOverlay } from '../../components/board/PauseOverlay';
import { EngineFallbackBanner } from '../../components/board/EngineFallbackBanner';
import { ConfirmButton } from '../../components/common/ui';
import { Term } from '../../components/common/Term';
import { OnlyMoveSprint } from './OnlyMoveSprint';

/** FR-OPEN-10: the Opening-to-Middlegame Bridge lasts 15 moves each (matches BRIDGE_CAP_PLIES in gameService). */
const BRIDGE_CAP_MOVES = 15;

const RESULT_TEXT: Record<string, string> = {
  CHECKMATE: 'Checkmate', STALEMATE: 'Stalemate', INSUFFICIENT_MATERIAL: 'Draw — not enough pieces to mate', RESIGNATION: 'Resigned',
  THREEFOLD_CLAIM: 'Draw claimed (threefold repetition)', FIFTY_MOVE_CLAIM: 'Draw claimed (50-move rule)', FIVEFOLD: 'Draw — fivefold repetition',
  SEVENTY_FIVE_MOVE: 'Draw — 75-move rule', TIME_FORFEIT: 'Lost on time', BRIDGE_CAP: 'The exercise ends after 15 moves each. Review it to see where the position stood.',
};

export function LiveGame({ initial, onExit }: { initial: LiveGameView; onExit(): void }) {
  const s = useServices();
  const go = useNav((n) => n.go);
  const setLocked = useNav((n) => n.setLocked);
  const [game, setGame] = useState(initial);
  const [coaching, setCoaching] = useState<CoachingPause | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resync, setResync] = useState(0);
  const [tb, setTb] = useState<TortureFeedbackView | null>(null);
  const [sprint, setSprint] = useState(false);
  const prefs = useAsync(() => s.settings.get(), []);
  const active = game.status === 'ACTIVE';
  // Frozen clock on an active game (after backgrounding or an app restart) ⇒ show the pause overlay.
  // The COACHING autopsy hold also freezes the clock, but then the autopsy overlay (not the pause overlay) is shown.
  const paused = active && !game.clock.runningSince && !coaching;

  useEffect(() => { setLocked(active); return () => setLocked(false); }, [active, setLocked]);
  // L-2: honours the Settings switch; native KeepAwake plugin on the phone (platform/keepAwake.ts).
  useKeepAwake(active, !prefs.loading && (prefs.data?.keepAwake ?? true));
  useAppLifecycle({
    onBackground: () => { if (active && game.clock.runningSince) void s.gameService.pause(game.id, 'BACKGROUNDED').then(setGame, () => undefined); },
    onForeground: () => { void s.gameService.getActiveGame().then((g) => { if (g && g.id === game.id) setGame(g); }, () => undefined); },
  }, active);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(errorText(e)); setResync((n) => n + 1); } finally { setBusy(false); }
  };

  const onMove = (uci: string) => run(async () => {
    const r = await s.gameService.commitMove({ gameId: game.id, uci, clientMoveId: newClientId(), clientTimeSpentMs: 0 });
    setGame(r.game);
    if (r.coaching) setCoaching(r.coaching);
    // Endgame practice is a teaching drill: exact tablebase feedback after each move (FR-END-02). Never in tournament modes.
    if (r.game.mode === 'ENDGAME' && pieceCount(r.game.fen) <= 7) {
      void s.training.endgames.tortureFeedback(r.game.id).then(setTb, () => setTb(null));
    }
  });
  const onClaim = (rule: ClaimableDraw) => run(async () => setGame(await s.gameService.claimDraw(game.id, rule)));
  const onResign = () => run(async () => setGame(await s.gameService.resign(game.id)));
  const onResume = () => run(async () => setGame(await s.gameService.resume(game.id)));

  // M-9 / FR-OPEN-10: the Bridge exercise ends by itself after 15 moves each, with no result (this is not a takeback).
  const isBridge = game.mode === 'BRIDGE';
  const bridgeMovesDone = game.moves.filter((m) => m.side === game.playerColor).length;
  const bridgeCapReached = isBridge && game.moves.length >= BRIDGE_CAP_MOVES * 2;
  useEffect(() => {
    if (!active || !bridgeCapReached || coaching) return;
    void s.gameService.endBridgeAtCap(game.id).then(setGame, (e: unknown) => setError(errorText(e)));
  }, [active, bridgeCapReached, coaching, game.id, s]);

  const last = game.moves[game.moves.length - 1];
  const turn = turnOf(game.fen);
  const isCoaching = game.mode === 'COACHING';

  if (sprint) return <div className="live-game"><OnlyMoveSprint onDone={onExit} /></div>;

  return (
    <div className="live-game">
      <EngineFallbackBanner active={game.engineFallback || game.engineImpl === 'STOCKFISH_WASM'} />
      <div className="live-head small muted">
        {isCoaching ? 'Coaching Mode — the coach stops you after inaccuracies, mistakes and blunders.' : 'Tournament rules: no hints, no evaluation, no take-backs.'}
        {isBridge && <> Opening-to-Middlegame Bridge: move {Math.min(BRIDGE_CAP_MOVES, bridgeMovesDone + (active && turn === game.playerColor ? 1 : 0))} of {BRIDGE_CAP_MOVES}; it ends after {BRIDGE_CAP_MOVES} moves each, with no result.</>}
      </div>
      <Clocks clock={game.clock} turn={turn} playerColor={game.playerColor} status={game.status} opponentName={game.opponentName} />
      <IronChessboard mode={isCoaching ? 'COACHING' : 'LIVE'} fen={game.fen} playerColor={game.playerColor}
        interactive={active && !paused && !busy && !coaching} lastMove={last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : undefined}
        onMove={(u) => void onMove(u)} resyncKey={resync} touchMoveStrict={game.touchMoveStrict}
        claimable={active ? game.claimable : []} onClaimDraw={(r) => void onClaim(r)}
        coaching={coaching} onLoadSandbox={(id) => s.coach.sandbox(id)} onResumeLive={() => void run(async () => { setGame(await s.gameService.resume(game.id)); setCoaching(null); })}
        onReport={(r) => s.coach.reportExplanation(r)} />
      {error && <p className="error" role="alert">{error}</p>}
      {game.mode === 'ENDGAME' && tb && (
        <p className={`small ${tb.available ? (tb.resultKept === false ? 'error' : '') : 'muted'}`} role="status" aria-label="Tablebase feedback">
          <Term id="tablebase" />: {tb.message}
        </p>
      )}
      {active && !coaching && (
        <div className="row live-actions">
          <ConfirmButton label="Resign" confirmLabel="Yes, resign" prompt="Resign this game? It counts as a loss." onConfirm={onResign} danger />
        </div>
      )}
      {!active && (
        <div className="card result" role="status" aria-label="Game result">
          <h2>{game.result === '*' ? 'Exercise complete' : game.result === '1/2-1/2' ? 'Draw' : (game.result === '1-0') === (game.playerColor === 'WHITE') ? 'You won' : 'You lost'} · {game.result === '*' ? 'no result' : game.result}</h2>
          <p>{RESULT_TEXT[game.terminationReason ?? ''] ?? game.terminationReason}</p>
          {game.mode === 'FATIGUE' && (
            <div className="banner" role="status">
              <strong>Round-7 Fatigue Gauntlet, part 2:</strong> a 20-minute Only-Move sprint. It starts when you press the button and cannot be paused.
              <div><button type="button" className="btn btn-primary" onClick={() => setSprint(true)}>Start the 20-minute sprint now</button></div>
            </div>
          )}
          <p className="small muted">Your game is being analysed on the phone. Every <Term id="inaccuracy" />, <Term id="mistake" /> and <Term id="blunder" /> becomes a review puzzle.</p>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => go('review', { gameId: game.id })}>Review this game</button>
            <button type="button" className="btn" onClick={onExit}>Back to the Arena</button>
          </div>
        </div>
      )}
      {paused && <PauseOverlay onResume={() => void onResume()} />}
    </div>
  );
}
