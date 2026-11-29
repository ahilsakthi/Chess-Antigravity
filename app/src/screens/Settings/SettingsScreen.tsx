// Settings: Lichess sign-in/out, backup & restore (FR-DATA-01/02), explanation reports, delete all data (FR-DATA-03),
// engine / Lc0 status, preferences, licences & source (Invariant 8).
import { useState } from 'react';
import { pickFile } from '../../platform/backupShare';
import { errorText, exportNotice, useAsync, useOnline, type ExportNotice } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { clearLocalAppData, useNav, useUi } from '../../ui/stores';
import type { AppSettings } from '../../ui/services';
import { Card, ConfirmButton, ErrorNote, Loading, OfflineBanner, Screen } from '../../components/common/ui';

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

  /** A string result is a success message; an ExportNotice carries its own tone (saved / not saved / failed). */
  const act = async (fn: () => Promise<string | ExportNotice | void>) => {
    setError(null); setMsg(null);
    try {
      const m = await fn();
      if (typeof m === 'string') setMsg({ tone: 'ok', text: m });
      else if (m) { if (m.tone === 'error') setError(m.text); else setMsg(m); }
    } catch (e) { setError(errorText(e)); }
  };
  const update = (patch: Partial<AppSettings>) => act(async () => {
    const next = await s.settings.update(patch);
    prefs.setData(next);
    if (patch.theme) setTheme(patch.theme);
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
              <button type="button" className="btn" disabled={!online} onClick={() => void act(async () => { const r = await s.lichess.syncGames(); lichess.reload(); return `Imported ${r.imported} games.`; })}>Import games now</button>
              <button type="button" className="btn" onClick={() => void act(async () => { lichess.setData(await s.lichess.signOut()); return 'Signed out. The saved login was erased from this phone.'; })}>Sign out</button>
            </div>
          </>
        ) : (
          <>
            <p className="small">Optional. Used for importing your games, opening statistics and perfect endgame answers. The app never helps during live games against people.</p>
            <button type="button" className="btn btn-primary" disabled={!online} onClick={() => void act(async () => { lichess.setData(await s.lichess.signIn()); })}>Sign in with Lichess</button>
          </>
        )}
        {prefs.data && (
          <label className="toggle"><input type="checkbox" checked={prefs.data.botSparring} onChange={(e) => void update({ botSparring: e.target.checked })} /> Lichess bot sparring (asks Lichess for permission to play bot games at your next sign-in; your account is never turned into a bot)</label>
        )}
      </Card>

      {gameLock.data?.locked && (
        <Card title="Analysis is locked">
          <p className="small">{gameLock.data.reason} This protects fair play: the app shows no engine analysis while a Lichess game may still be running.</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => void act(async () => { const r = await s.lichess.clearLiveGameLock(); gameLock.reload(); return r.message; })}>Ask Lichess if my game is over</button>
            <ConfirmButton label="My game is over" confirmLabel="Yes, my game is over" prompt="Only confirm if your Lichess game has really finished. Playing on while analysis is open breaks fair play." onConfirm={() => void act(async () => { const r = await s.lichess.clearLiveGameLock({ confirmedGameOver: true }); gameLock.reload(); return r.message; })} />
          </div>
        </Card>
      )}

      <Card title="Backup & restore">
        <p className="small">Save everything to one file (for example to Google Drive). Your Lichess login is never included. If the phone is lost without a backup, the data is gone.</p>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => void act(async () => { const r = await s.files.exportBackup(); return exportNotice(r, `Backup saved: ${r.fileName}`); })}>Export backup</button>
          <button type="button" className="btn" onClick={() => void act(async () => {
            const f = await pickFile();
            if (!f) return { tone: 'note', text: 'Nothing was restored: no file was chosen.' } as ExportNotice;
            const r = await s.backup.restore(f.bytes);
            if (!r.ok) throw new Error(r.message);
            return r.message;
          })}>Restore from file</button>
        </div>
        {prefs.data && <label className="toggle"><input type="checkbox" checked={prefs.data.backupReminderWeekly} onChange={(e) => void update({ backupReminderWeekly: e.target.checked })} /> Weekly backup reminder</label>}
      </Card>

      <Card title="Explanation reports">
        <p className="small">Reports you made with "Report this explanation" ({reports.data ?? 0} not yet shared). Share them so the wording can be fixed.</p>
        <button type="button" className="btn" disabled={!reports.data} onClick={() => void act(async () => { const r = await s.files.exportExplanationReports(); reports.reload(); return exportNotice(r, `Shared ${r.count} reports.`); })}>Share reports</button>
      </Card>

      <Card title="Preferences">
        {prefs.data && (
          <>
            <label className="field">Theme
              <select value={prefs.data.theme} onChange={(e) => void update({ theme: e.target.value as AppSettings['theme'] })}>
                <option value="system">Follow phone</option><option value="light">Light</option><option value="dark">Dark</option>
              </select>
            </label>
            <label className="toggle"><input type="checkbox" checked={prefs.data.touchMoveDefault} onChange={(e) => void update({ touchMoveDefault: e.target.checked })} /> Touch-move on by default</label>
            <label className="toggle"><input type="checkbox" checked={prefs.data.fadingBoardDefault} onChange={(e) => void update({ fadingBoardDefault: e.target.checked })} /> Fading board on by default (Blind Gym)</label>
            <label className="toggle"><input type="checkbox" checked={prefs.data.keepAwake} onChange={(e) => void update({ keepAwake: e.target.checked })} /> Keep screen awake during games</label>
            <label className="field">Surprise sidelines in opening drills: {prefs.data.shockPct}%
              <input type="range" min={0} max={50} value={prefs.data.shockPct} onChange={(e) => void update({ shockPct: Number(e.target.value) })} />
            </label>
          </>
        )}
      </Card>

      <Card title="Engine">
        {engine.data ? (
          <ul className="plain">
            <li>Main engine: {engine.data.nativeOk ? 'Stockfish (native) ✓' : 'not available'}</li>
            <li>Backup engine: {engine.data.wasmFallbackActive ? 'in use (Stockfish WASM)' : 'standby (Stockfish WASM)'}</li>
            <li>Human-like engine (Lc0/Maia): {engine.data.lc0Enabled ? 'on' : engine.data.lc0Mode === 'OFF' ? 'not included in this build' : 'off on this phone (Stockfish versions used)'}</li>
            {engine.data.benchmarkNps && <li className="small muted">Speed: {Math.round(engine.data.benchmarkNps / 1000)}k positions/s · measured {engine.data.measuredAt?.slice(0, 10)}</li>}
          </ul>
        ) : <Loading />}
        <button type="button" className="btn" onClick={() => void act(async () => { await s.training.calibration.runBenchmark(); engine.reload(); return 'Speed test finished.'; })}>Re-run phone speed test</button>
        <button type="button" className="btn" onClick={() => go('calibration')}>Calibration</button>
      </Card>

      <Card title="About & licences">
        {lic.data && <p>{lic.data.app.name} is free software ({lic.data.app.licence}). Its source code is public: <a href={lic.data.sourceUrl} target="_blank" rel="noreferrer">{lic.data.sourceUrl}</a></p>}
        <button type="button" className="btn" onClick={() => go('about')}>Licences and source code</button>
      </Card>

      <Card title="Delete all data" tone="danger">
        <p className="small">Erases every game, drill and setting on this phone and signs you out of Lichess. This cannot be reversed. Make a backup first if you might want it back.</p>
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
            clearLocalAppData(); // L-4: gf.seenTerms and every other gf.* key
            setTheme('system');
            lichess.reload(); reports.reload(); activeGame.reload();
            return 'All data deleted.';
          })} />
      </Card>
    </Screen>
  );
}
