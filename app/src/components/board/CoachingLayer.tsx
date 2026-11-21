import { useMemo, useState } from 'react';
import type { Color } from '../../shared/types';
import { applyUci, sanLineToUci } from '../../ui/chess';
import type { CoachingPause, ExplanationReport, SandboxLine } from '../../ui/services';
import { errorText } from '../../ui/hooks';
import { AutopsyCard } from '../coaching/AutopsyCard';
import { Term } from '../common/Term';
import { BoardSurface } from './BoardSurface';

interface Sandbox { fens: string[]; sans: string[]; idx: number; }

function buildSandbox(line: SandboxLine): Sandbox {
  const ucis = line.uciLine.length ? line.uciLine : sanLineToUci(line.startFen, line.sanLine);
  const fens = [line.startFen];
  const sans: string[] = [];
  let cur = line.startFen;
  for (const u of ucis) { const r = applyUci(cur, u); if (!r) break; fens.push(r.fen); sans.push(r.san); cur = r.fen; }
  return { fens, sans, idx: 0 };
}

/**
 * Coaching pause (§6.1.2, FR-COACH-07): autopsy bottom sheet with red/green arrows; the refutation can be stepped
 * through on a local copy badged READ-ONLY SANDBOX; "Resume live game" returns to the committed position.
 * No control here can change the live game.
 */
export function CoachingLayer({ pause, orientation, onLoadSandbox, onResumeLive, onReport }: {
  pause: CoachingPause; orientation: Color;
  onLoadSandbox?(moveId: string): Promise<SandboxLine>;
  onResumeLive?(): void;
  onReport?(r: ExplanationReport): Promise<void>;
}) {
  const [sandbox, setSandbox] = useState<Sandbox | null>(null);
  const [error, setError] = useState<string | null>(null);
  const noDests = useMemo(() => new Map<string, string[]>(), []);
  const fs = pause.autopsy.factSheet;

  const openSandbox = async () => {
    setError(null);
    try {
      const line = onLoadSandbox ? await onLoadSandbox(pause.moveId) : { startFen: pause.fenAfter, sanLine: fs.refutation_line_san, uciLine: [] };
      setSandbox(buildSandbox(line));
    } catch (e) { setError(errorText(e)); }
  };

  const fen = sandbox ? sandbox.fens[sandbox.idx]! : pause.fenAfter;
  return (
    <div className="coaching-layer">
      {sandbox && <div className="sandbox-badge" role="status">READ-ONLY SANDBOX <span className="small">(<Term id="sandbox">practice copy</Term>)</span></div>}
      <BoardSurface fen={fen} orientation={orientation} movableColor={null} dests={noDests} draggable={false} showDests={false}
        arrows={sandbox ? [] : fs.board_arrows} label={sandbox ? 'Sandbox board' : 'Coaching board'} />
      <div className="bottom-sheet" role="dialog" aria-label="Coach explanation">
        {sandbox ? (
          <div className="sandbox-controls">
            <p>Refutation: {sandbox.sans.map((s, i) => <span key={i} className={i === sandbox.idx - 1 ? 'mv mv-current' : 'mv'}>{s} </span>)}</p>
            <div className="row">
              <button type="button" className="btn" disabled={sandbox.idx === 0} onClick={() => setSandbox({ ...sandbox, idx: sandbox.idx - 1 })}>◀ Back</button>
              <button type="button" className="btn" disabled={sandbox.idx >= sandbox.fens.length - 1} onClick={() => setSandbox({ ...sandbox, idx: sandbox.idx + 1 })}>Next ▶</button>
              <button type="button" className="btn" onClick={() => setSandbox(null)}>Leave sandbox</button>
            </div>
          </div>
        ) : (
          <AutopsyCard output={pause.autopsy} moveId={pause.moveId} onReport={onReport} />
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          {!sandbox && fs.refutation_line_san.length > 0 && <button type="button" className="btn" onClick={() => void openSandbox()}>Step through refutation</button>}
          <button type="button" className="btn btn-primary" onClick={() => onResumeLive?.()}>Resume live game</button>
        </div>
      </div>
    </div>
  );
}
