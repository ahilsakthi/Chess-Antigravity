// One-move teaching drill (SRS, puzzles, journal, middlegame). The answer is committed before feedback;
// there is no retry/take-back of a committed answer (FR-OPEN-04, FR-MID-03).
import { useEffect, useState, type ReactNode } from 'react';
import type { Color } from '../../shared/types';
import { applyUci } from '../../ui/chess';
import { errorText } from '../../ui/hooks';
import { IronChessboard } from './IronChessboard';

/** correct: null = answer recorded without grading (e.g. calibration test). */
export interface DrillFeedback { correct: boolean | null; text: ReactNode; }

export function DrillBoard({ fen, playerColor, blind, fading, onAnswer, onNext, nextLabel = 'Next', header }: {
  fen: string; playerColor: Color; blind?: boolean; fading?: boolean;
  onAnswer(uci: string): Promise<DrillFeedback>;
  onNext?(): void; nextLabel?: string; header?: ReactNode;
}) {
  const [shownFen, setShownFen] = useState(fen);
  const [feedback, setFeedback] = useState<DrillFeedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setShownFen(fen); setFeedback(null); setError(null); }, [fen]);

  const answer = async (uci: string) => {
    setBusy(true); setError(null);
    const after = applyUci(fen, uci);
    if (after) setShownFen(after.fen);
    try { setFeedback(await onAnswer(uci)); } catch (e) { setError(errorText(e)); setShownFen(fen); } finally { setBusy(false); }
  };

  return (
    <div className="drill">
      {header}
      <IronChessboard mode={blind ? 'BLIND' : 'LIVE'} fen={shownFen} playerColor={playerColor} interactive={!feedback && !busy}
        onMove={(u) => void answer(u)} fading={fading} />
      {error && <p className="error" role="alert">{error}</p>}
      {feedback && (
        <div className={`feedback ${feedback.correct === null ? '' : feedback.correct ? 'ok' : 'bad'}`} role="status">
          <strong>{feedback.correct === null ? 'Saved.' : feedback.correct ? '✓ Correct' : '✗ Not this time'}</strong> <span>{feedback.text}</span>
          {onNext && <div><button type="button" className="btn btn-primary" onClick={onNext}>{nextLabel}</button></div>}
        </div>
      )}
    </div>
  );
}
