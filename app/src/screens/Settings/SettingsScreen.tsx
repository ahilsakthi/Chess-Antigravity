// Settings: Lichess sign-in/out, backup & restore (FR-DATA-01/02), explanation reports, delete all data (FR-DATA-03),
// engine / Lc0 status, preferences, licences & source (Invariant 8).
import { useState } from 'react';
import { pickFile } from '../../platform/backupShare';
import { errorText, exportNotice, useAsync, useOnline, type ExportNotice } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { clearLocalAppData, useNav, useUi } from '../../ui/stores';
import type { AppSettings } from '../../ui/services';
import { Card, ConfirmButton, ErrorNote, Loading, OfflineBanner, RowLink, Screen } from '../../components/common/ui';

export function SettingsScreen() {
  const s = useServices();
  const online = useOnline();
  const go = useNav((n) => n.go);
  const setTheme = useUi((u) => u.setTheme);
  const lichess = useAsync(() => s.lichess.status(), []);
  const engine = useAsync(() => s.settings.engineStatus(), []);
  const prefs = useAsync(() => s.settings.get(), []);
  const lic = useAsync(() => s.settings.licences(), []);
  const reports = useAsync(() => s.coach.pendingReports(), []);
  const activeGame = useAsync(() => s.gameService.getActiveGame(), []);
  const gameLock = useAsync(() => s.lichess.liveGameLock(), []);
  const [msg, setMsg] = useState<ExportNotice | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Anything that waits on the network or the disk says so: sign-in, import, share, backup.
  const [busy, setBusy] = useState<string | null>(null);

  /** A string result is a success message; an ExportNotice carries its own tone (saved / not saved / failed). */
  const act = async (fn: () => Promise<string | ExportNotice | void>, busyWith?: string) => {
    setError(null); setMsg(null);
    if (busyWith) setBusy(busyWith);
    try {
      const m = await fn();
      if (typeof m === 'string') setMsg({ tone: 'ok', text: m });
      else if (m) { if (m.tone === 'error') setError(m.text); else setMsg(m); }
    } catch (e) { setError(errorText(e)); }
    finally { if (busyWith) setBusy(null); }
  };
  const update = (patch: Partial<AppSettings>) => act(async () => {
    const next = await s.settings.update(patch);
    prefs.setData(next);
    if (patch.theme) setTheme(patch.theme);
    // Board and pieces change on the spot: the next board you open uses them.
    if (patch.boardTheme) document.documentElement.dataset.board = patch.boardTheme;
    if (patch.pieceTheme) document.documentElement.dataset.pieces = patch.pieceTheme;
  });

  return (
    <Screen title="Settings">
      {msg && <p className={msg.tone === 'ok' ? 'ok' : 'muted'} role="status">{msg.text}</p>}
      <ErrorNote error={error} />

      <Card title="Lichess account">
        <OfflineBanner online={online} feature="Lichess sign-in and game import" />
        {lichess.loading ? <Loading /> : lichess.data?.signedIn ? (
          <>
            <p>Signed in as <strong>{lichess.data.username}</strong>.{lichess.data.lastSyncAt && <span className="small muted"> Last import {lichess.data.lastSyncAt.slice(0, 16).replace('T', ' ')}</span>}</p>
            <div className="row">
              <button type="button" className="btn" disabled={!online} onClick={() => void act(async () => { const r = await s.lichess.syncGames(); lichess.reload(); return `Imported ${r.imported} games.`; }, 'import')}>{busy === 'import' ? 'Importing…' : 'Import games now'}</button>
              <button type="button" className="btn" onClick={() => void act(async () => { lichess.setData(await s.lichess.signOut()); return 'Signed out. The saved login was erased from this phone.'; })}>Sign out</button>
            </div>
          </>
        ) : (
          <>
            <p className="small">Optional. Imports your games and opening stats.</p>
            <button type="button" className="btn btn-primary" disabled={!online || busy === 'signin'} onClick={() => void act(async () => { lichess.setData(await s.lichess.signIn()); }, 'signin')}>Sign in with Lichess</button>
            {busy === 'signin' && <Loading what="Waiting for you to finish signing in" />}
          </>
        )}
        {prefs.data && (
          <label className="toggle"><input type="checkbox" checked={prefs.data.botSparring} onChange={(e) => void update({ botSparring: e.target.checked })} /> Lichess bot sparring</label>
        )}
      </Card>

      {gameLock.data?.locked && (
        <Card title="Analysis is locked">
          <p className="small">{gameLock.data.reason}</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => void act(async () => { const r = await s.lichess.clearLiveGameLock(); gameLock.reload(); return r.message; })}>Ask Lichess if my game is over</button>
            <ConfirmButton label="My game is over" confirmLabel="Yes, my game is over" prompt="Only confirm if your Lichess game has really finished. Playing on while analysis is open breaks fair play." onConfirm={() => void act(async () => { const r = await s.lichess.clearLiveGameLock({ confirmedGameOver: true }); gameLock.reload(); return r.message; })} />
          </div>
        </Card>
      )}

      <Card title="Explanation reports">
        <p className="small">When an explanation looks wrong, report it on the game review screen. Reports waiting to be shared: {reports.data ?? 0}.</p>
        <button type="button" className="btn" disabled={!reports.data} onClick={() => void act(async () => { const r = await s.files.exportExplanationReports(); reports.reload(); return exportNotice(r, `Shared ${r.count} reports.`); }, 'share')}>{busy === 'share' ? 'Sharing…' : 'Share reports'}</button>
      </Card>

      <Card title="Preferences">
        {prefs.data && (
          <>
            <label className="field">Theme
              <select value={prefs.data.theme} onChange={(e) => void update({ theme: e.target.value as AppSettings['theme'] })}>
                <option value="system">Follow phone</option><option value="light">Light</option><option value="dark">Dark</option>
              </select>
            </label>
            <label className="toggle"><input type="checkbox" checked={prefs.data.touchMoveDefault} onChange={(e) => void update({ touchMoveDefault: e.target.checked })} /> Touch-move on by default (once you touch a piece you must move it)</label>
            <label className="toggle"><input type="checkbox" checked={prefs.data.fadingBoardDefault} onChange={(e) => void update({ fadingBoardDefault: e.target.checked })} /> Fading board by default</label>
            <label className="toggle"><input type="checkbox" checked={prefs.data.keepAwake} onChange={(e) => void update({ keepAwake: e.target.checked })} /> Keep screen awake during games</label>
            <label className="field">Board
              <select value={prefs.data.boardTheme} onChange={(e) => void update({ boardTheme: e.target.value as AppSettings['boardTheme'] })}>
                <option value="classic">Classic brown</option><option value="paper">Paper</option><option value="green">Green</option>
              </select>
            </label>
            <label className="field">Pieces
              <select value={prefs.data.pieceTheme} onChange={(e) => void update({ pieceTheme: e.target.value as AppSettings['pieceTheme'] })}>
                <option value="classic">Classic</option><option value="bold">Bold edge</option>
              </select>
            </label>
            <label className="field">How often a surprise line appears in opening practice: {prefs.data.shockPct}%
              <input type="range" min={0} max={50} value={prefs.data.shockPct} onChange={(e) => void update({ shockPct: Number(e.target.value) })} />
            </label>
          </>
        )}
      </Card>

      <Card title="Engine">
        <p className="small muted">The program that plays the moves and checks them.</p>
        {engine.data ? (
          <ul className="plain">
            <li>Main engine: {engine.data.nativeOk ? 'Stockfish, running on this phone ✓' : 'not available'}</li>
            <li>Backup engine (used only if the main one fails): {engine.data.wasmFallbackActive ? 'in use' : 'standing by'}</li>
            <li>Human-like opponent engine: {engine.data.lc0Enabled ? 'on' : engine.data.lc0Mode === 'OFF' ? 'not included in this build' : 'off on this phone'}</li>
            {engine.data.benchmarkNps && <li className="small muted">Speed: about {Math.round(engine.data.benchmarkNps / 1000)} thousand positions a second · measured {engine.data.measuredAt?.slice(0, 10)}</li>}
          </ul>
        ) : <Loading />}
        <button type="button" className="btn" onClick={() => void act(async () => { await s.training.calibration.runBenchmark(); engine.reload(); return 'Speed test finished.'; })}>Re-run phone speed test</button>
      </Card>

      <RowLink title="Licences and source code" onClick={() => go('about')} />

      <Card title="Delete all data" tone="danger">
        <p className="small">Erases every game, every practice result and every setting on this phone. This cannot be undone.</p>
        {activeGame.data && <p className="error small" role="alert">You have a game in progress. Deleting everything resigns it first and records a loss.</p>}
        <ConfirmButton label="Delete all data…" confirmLabel="Delete everything" danger requireText="DELETE"
          prompt={activeGame.data ? 'Delete all training data from this phone? This resigns your game in progress and records a loss.' : 'Delete all training data from this phone?'}
          onConfirm={() => act(async () => {
            // M-6: the game in progress is resigned (a recorded loss) ONLY because the player confirmed the warning above.
            const live = await s.gameService.getActiveGame();
            if (live && !activeGame.data) { activeGame.reload(); throw new Error('A game is in progress. Press Delete all data again and confirm that it is resigned (recorded as a loss).'); }
            try { await s.backup.deleteAllData(live ? { resignActiveGame: true } : undefined); } catch (e) {
              if ((e as { code?: string }).code === 'ACTIVE_GAME_IN_PROGRESS') { activeGame.reload(); throw new Error('Your game in progress is still running, so nothing was deleted. Resign it, then try again.'); }
              throw e;
            }
            clearLocalAppData(); // L-4: every gf.* key
            setTheme('system');
            lichess.reload(); reports.reload(); activeGame.reload();
            return 'All data deleted.';
          })} />
      </Card>
    </Screen>
  );
}
