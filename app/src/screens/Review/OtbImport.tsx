// Manual OTB game import (FR-LICH-05): paste PGN text, pick a .pgn file, or "Share" a PGN to the app from another Android app
// (the text arrives through the share-to-app deep link and is placed in the box). Only FINISHED games are accepted
// (Result 1-0 / 0-1 / 1/2-1/2): a game with Result "*" might still be running (Invariant 5), so it is refused.
import { useEffect, useState } from 'react';
import type { Color } from '../../shared/types';
import { pickFile } from '../../platform/backupShare';
import { errorText } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useUi } from '../../ui/stores';
import type { PgnImportSummary } from '../../ui/services';
import { Card, ErrorNote } from '../../components/common/ui';

export function OtbImportCard({ onImported }: { onImported(): void }) {
  const s = useServices();
  const shared = useUi((u) => u.sharedPgn);
  const setShared = useUi((u) => u.setSharedPgn);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [side, setSide] = useState<Color | 'AUTO'>('AUTO');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PgnImportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A PGN shared from another app lands in the box (and the card is shown open).
  useEffect(() => { if (shared) { setText(shared); setResult(null); setError(null); setShared(null); } }, [shared, setShared]);

  const run = async () => {
    setBusy(true); setError(null); setResult(null);
    try {
      const r = await s.lichess.importPgn(text, { ...(name.trim() ? { playerName: name.trim() } : {}), ...(side !== 'AUTO' ? { playerColor: side } : {}) });
      setResult(r);
      if (r.imported > 0) { setText(''); onImported(); }
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const choose = async () => {
    setError(null);
    try { const f = await pickFile(['application/x-chess-pgn', 'text/plain', '.pgn']); if (f) setText(new TextDecoder().decode(f.bytes)); } catch (e) { setError(errorText(e)); }
  };

  return (
    <Card title="Import an over-the-board game">
      <p className="small">Paste a PGN, choose a .pgn file, or share one to this app from another app. Finished games only. Clock times ([%clk]) are used when present. Your mistakes go into the Mistake Journal after the analysis.</p>
      <label className="field">PGN text
        <textarea aria-label="PGN text" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'[Event "Club night"]\n[White "…"]\n[Black "…"]\n[Result "1-0"]\n\n1. e4 e5 …'} />
      </label>
      <div className="row">
        <label className="field">Your name in the PGN (optional)<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">I played
          <select aria-label="I played" value={side} onChange={(e) => setSide(e.target.value as Color | 'AUTO')}>
            <option value="AUTO">Find me by name</option><option value="WHITE">White</option><option value="BLACK">Black</option>
          </select>
        </label>
      </div>
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => void run()}>Import game</button>
        <button type="button" className="btn" onClick={() => void choose()}>Choose .pgn file</button>
      </div>
      <ErrorNote error={error} />
      {result && (
        <div role="status" aria-label="Import result">
          <p className={result.imported > 0 ? 'ok' : 'muted'}>
            Imported {result.imported} game{result.imported === 1 ? '' : 's'}{result.imported > 0 ? ' (analysis runs in the background)' : ''}.
            {result.duplicates > 0 && <> {result.duplicates} already in the app.</>}
          </p>
          {result.errors.length > 0 && <ul className="plain small error">{result.errors.map((e) => <li key={e.index}>Game {e.index + 1}: {e.message}</li>)}</ul>}
        </div>
      )}
    </Card>
  );
}
