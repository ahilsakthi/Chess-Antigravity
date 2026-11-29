// First-run puzzle import (C-3, FR-TAC-01): the bundled rating-sliced pack is copied into the database in the background.
// This banner tells the player what is happening, and says so plainly when the build has no pack (NO_PACK) or the import failed.
import { usePuzzlePack } from '../../ui/hooks';

export function puzzlePackMessage(p: { status: string; imported: number; total: number; error?: string | undefined }): { tone: 'busy' | 'warn' | 'error'; text: string } | null {
  switch (p.status) {
    case 'IMPORTING': {
      const pct = p.total > 0 ? ` ${Math.min(100, Math.floor((p.imported / p.total) * 100))}%` : '';
      return { tone: 'busy', text: `Preparing your puzzles…${pct}${p.total > 0 ? ` (${p.imported.toLocaleString()} of ${p.total.toLocaleString()})` : ''} This happens once; the rest of the app keeps working. Puzzle training opens when it finishes.` };
    }
    case 'NO_PACK':
      return { tone: 'warn', text: 'This build does not include the puzzle pack, so there are no rated puzzles on this phone: the ladder, warm-up, Woodpecker sets and the calibration puzzle test cannot run. Everything else works. Install a release build that includes the pack.' };
    case 'FAILED':
      return { tone: 'error', text: `The puzzles could not be prepared${p.error ? ` (${p.error})` : ''}. Close and reopen the app to try again. Nothing else is affected.` };
    default:
      return null;
  }
}

export function PuzzlePackBanner() {
  const p = usePuzzlePack();
  const m = puzzlePackMessage(p);
  if (!m) return null;
  return (
    <div className={`banner${m.tone === 'busy' ? '' : ' banner-warn'}`} role={m.tone === 'error' ? 'alert' : 'status'} aria-label="Puzzle pack">
      {m.text}
      {m.tone === 'busy' && p.total > 0 && <progress className="pack-progress" max={p.total} value={p.imported} aria-label="Puzzle import progress" />}
    </div>
  );
}
