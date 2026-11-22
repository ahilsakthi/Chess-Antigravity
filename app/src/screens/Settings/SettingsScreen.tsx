// Settings: Lichess sign-in/out, backup & restore (FR-DATA-01/02), explanation reports, delete all data (FR-DATA-03),
// engine / Lc0 status, preferences, licences & source (Invariant 8).
import { useRef, useState } from 'react';
import { errorText, saveFile, useAsync, useOnline } from '../../ui/hooks';
import { useServices } from '../../ui/ServicesContext';
import { useNav, useUi } from '../../ui/stores';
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
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const act = async (fn: () => Promise<string | void>) => {
    setError(null); setMsg(null);
    try { const m = await fn(); if (m) setMsg(m); } catch (e) { setError(errorText(e)); }
  };
  const update = (patch: Partial<AppSettings>) => act(async () => {
    const next = await s.settings.update(patch);
    prefs.setData(next);
    if (patch.theme) setTheme(patch.theme);
  });

  return (
    <Screen title="Settings">
      {msg && <p className="ok" role="status">{msg}</p>}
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

      <Card title="Backup & restore">
        <p className="small">Save everything to one file (for example to Google Drive). Your Lichess login is never included. If the phone is lost without a backup, the data is gone.</p>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => void act(async () => { const b = await s.backup.export(); saveFile(b.fileName, b.bytes); return `Backup ready: ${b.fileName}`; })}>Export backup</button>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>Restore from file</button>
          <input ref={fileRef} type="file" hidden aria-label="Backup file" onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void act(async () => { const r = await s.backup.restore(new Uint8Array(await f.arrayBuffer())); if (!r.ok) throw new Error(r.message); return r.message; });
            e.target.value = '';
          }} />
        </div>
        {prefs.data && <label className="toggle"><input type="checkbox" checked={prefs.data.backupReminderWeekly} onChange={(e) => void update({ backupReminderWeekly: e.target.checked })} /> Weekly backup reminder</label>}
      </Card>

      <Card title="Explanation reports">
        <p className="small">Reports you made with "Report this explanation" ({reports.data ?? 0} not yet shared). Share them so the wording can be fixed.</p>
        <button type="button" className="btn" disabled={!reports.data} onClick={() => void act(async () => { const r = await s.coach.exportReports(); saveFile(r.fileName, r.text, 'text/markdown'); reports.reload(); return `Shared ${r.count} reports.`; })}>Share reports</button>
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
        {lic.data && (
          <>
            <p>{lic.data.app.name} is free software ({lic.data.app.licence}). It includes GPL-licensed chess engines, so its source code is available to anyone who has the app.</p>
            <p>Source code: <a href={lic.data.sourceUrl} target="_blank" rel="noreferrer">{lic.data.sourceUrl}</a></p>
            <ul className="plain small">{lic.data.thirdParty.map((l) => <li key={l.name}>{l.name} — {l.licence}</li>)}</ul>
          </>
        )}
      </Card>

      <Card title="Delete all data" tone="danger">
        <p className="small">Erases every game, drill and setting on this phone and signs you out of Lichess. This cannot be reversed. Make a backup first if you might want it back.</p>
        <ConfirmButton label="Delete all data…" confirmLabel="Delete everything" danger requireText="DELETE"
          prompt="Delete all training data from this phone?"
          onConfirm={() => act(async () => { await s.backup.deleteAllData(); lichess.reload(); reports.reload(); return 'All data deleted.'; })} />
      </Card>
    </Screen>
  );
}
