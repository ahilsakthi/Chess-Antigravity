import { useMemo, useState } from 'react';
import type { Color, PvLine } from '../../shared/types';
import { applyUci, boardMoveToUci, legalDests, turnOf, uciLineToSan } from '../../ui/chess';
import type { ReviewAnalysisContext, ReviewView } from '../../ui/services';
import { errorText } from '../../ui/hooks';
import { BoardSurface } from './BoardSurface';
import { fullMoveNumberAtPly } from '../../domain/startPosition';

interface VarMove { uci: string; san: string; fen: string; }
interface Variation { fromIdx: number; moves: VarMove[]; }

const TIER_GLYPH: Record<string, string> = { INACCURACY: '?!', MISTAKE: '?', BLUNDER: '??' };

function evalText(l: PvLine): string {
  if (l.mate !== null) return `mate in ${Math.abs(l.mate)}${l.mate < 0 ? ' (against side to move)' : ''}`;
  const cp = (l.cp ?? 0) / 100;
  return `${cp >= 0 ? '+' : ''}${cp.toFixed(2)}`;
}

/**
 * Post-game review (§6.1.3, FR-RULE-05): free navigation, side variations on a local copy and engine lines for positions
 * that come from the reviewed game. There is NO free-FEN "set up a position" box (Invariant 5, M-2): every analysis
 * request carries a ReviewAnalysisContext naming the game, the ply the variation starts from and its moves.
 * Only ever rendered for COMPLETED games — IronChessboard guards this.
 */
export function ReviewLayer({ review, orientation, onAnalyse }: { review: ReviewView; orientation: Color; onAnalyse?(fen: string, ctx: ReviewAnalysisContext): Promise<PvLine[]>; }) {
  const moves = review.moves;
  const [idx, setIdx] = useState(moves.length);
  const [variation, setVariation] = useState<Variation | null>(null);
  const [vIdx, setVIdx] = useState(0);
  const [lines, setLines] = useState<{ fen: string; lines: PvLine[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mainFen = (i: number) => (i === 0 ? review.startingFen : moves[i - 1]!.fenAfter);
  const baseFen = (variation ? (vIdx === 0 ? mainFen(variation.fromIdx) : variation.moves[vIdx - 1]!.fen) : mainFen(idx));
  const dests = useMemo(() => legalDests(baseFen), [baseFen]);
  const lastMove = useMemo<[string, string] | undefined>(() => {
    const u = variation && vIdx > 0 ? variation.moves[vIdx - 1]!.uci : !variation && idx > 0 ? moves[idx - 1]!.uci : undefined;
    return u ? [u.slice(0, 2), u.slice(2, 4)] : undefined;
  }, [variation, vIdx, idx, moves]);

  const onBoardMove = (orig: string, dest: string) => {
    const uci = boardMoveToUci(baseFen, orig, dest);
    const r = applyUci(baseFen, uci);
    if (!r) return;
    if (!variation) { setVariation({ fromIdx: idx, moves: [{ uci, ...r }] }); setVIdx(1); return; }
    setVariation({ ...variation, moves: [...variation.moves.slice(0, vIdx), { uci, ...r }] });
    setVIdx(vIdx + 1);
  };

  const nav = (to: 'first' | 'prev' | 'next' | 'last') => {
    if (variation) {
      const max = variation.moves.length;
      setVIdx(to === 'first' ? 0 : to === 'last' ? max : to === 'prev' ? Math.max(0, vIdx - 1) : Math.min(max, vIdx + 1));
    } else {
      setIdx(to === 'first' ? 0 : to === 'last' ? moves.length : to === 'prev' ? Math.max(0, idx - 1) : Math.min(moves.length, idx + 1));
    }
  };

  const analyse = async () => {
    if (!onAnalyse) return;
    setError(null);
    // The context proves the position is derived from this game: its start ply (0 = start position) plus the side-variation moves.
    const ctx: ReviewAnalysisContext = variation
      ? { gameId: review.game.id, fromPly: variation.fromIdx, variation: variation.moves.slice(0, vIdx).map((m) => m.uci) }
      : { gameId: review.game.id, fromPly: idx };
    try { setLines({ fen: baseFen, lines: await onAnalyse(baseFen, ctx) }); } catch (e) { setError(errorText(e)); }
  };

  const currentMove = !variation && idx > 0 ? moves[idx - 1] : undefined;
  const autopsy = currentMove ? review.autopsies.find((a) => a.moveId === currentMove.id) : undefined;

  return (
    <div className="review-layer">
      <div className="review-status small" role="status">
        {variation ? 'Side variation (local copy — the game record is unchanged)' : `Move ${idx} of ${moves.length}`}
      </div>
      <BoardSurface fen={baseFen} orientation={orientation} movableColor={turnOf(baseFen)} dests={dests} draggable showDests
        lastMove={lastMove} arrows={autopsy ? autopsy.output.factSheet.board_arrows : []} onMove={onBoardMove} label="Review board" />
      <div className="review-nav row" aria-label="Review navigation">
        <button type="button" className="btn" aria-label="First move" onClick={() => nav('first')}>⏮</button>
        <button type="button" className="btn" aria-label="Previous move" onClick={() => nav('prev')}>◀</button>
        <button type="button" className="btn" aria-label="Next move" onClick={() => nav('next')}>▶</button>
        <button type="button" className="btn" aria-label="Last move" onClick={() => nav('last')}>⏭</button>
      </div>
      <div className="row">
        {variation && <button type="button" className="btn" onClick={() => { setVariation(null); setVIdx(0); }}>Back to game line</button>}
        {onAnalyse && <button type="button" className="btn" onClick={() => void analyse()}>Show engine lines</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {lines && lines.fen === baseFen && (
        <ol className="engine-lines" aria-label="Engine lines">
          {lines.lines.map((l) => <li key={l.multipv}><strong>{evalText(l)}</strong> <code>{uciLineToSan(lines.fen, l.moves).join(' ')}</code> <span className="muted small">depth {l.depth}</span></li>)}
        </ol>
      )}
      {currentMove?.tier && TIER_GLYPH[currentMove.tier] && <p className="small">This move was marked <strong>{currentMove.san}{TIER_GLYPH[currentMove.tier]}</strong> — see its explanation below.</p>}
      <div className="move-list" aria-label="Moves">
        {moves.map((m, i) => (
          <button key={m.id} type="button" className={`mv-btn${!variation && idx === i + 1 ? ' mv-current' : ''}${m.isRootCause ? ' mv-root' : ''}`}
            onClick={() => { setVariation(null); setIdx(i + 1); }}>
            {m.side === 'WHITE' ? `${fullMoveNumberAtPly(review.startingFen, m.ply)}. ` : i === 0 ? `${fullMoveNumberAtPly(review.startingFen, m.ply)}… ` : ''}{m.san}{m.tier ? TIER_GLYPH[m.tier] ?? '' : ''}
          </button>
        ))}
        {variation && <span className="variation">({variation.moves.map((m) => m.san).join(' ')})</span>}
      </div>
    </div>
  );
}
