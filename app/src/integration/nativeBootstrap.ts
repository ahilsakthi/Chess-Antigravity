// Android (Capacitor) wiring for the real services. Loaded only when Capacitor.isNativePlatform() is true
// (main.tsx imports this module dynamically, so the plain-browser demo never loads native adapters).
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { Browser } from '@capacitor/browser';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import stockfishJsUrl from 'stockfish/bin/stockfish-19-lite-single.js?url';
import stockfishWasmUrl from 'stockfish/bin/stockfish-19-lite-single.wasm?url';
import { openCapacitorDb } from '../data/capacitorDb';
import { migrate } from '../data/migrate';
import { openSqlJsDb } from '../data/sqljsDb';
import { EngineBridge } from '../engine/engineBridge';
import { wasmEngineFactory, type WorkerLike } from '../engine/wasmEngine';
import {
  closeAllLichessStreams, createBackgroundJobNotifier, createCapacitorHttpClient, createConnectivity, createNativeEngine,
  createAppUpdater, createNativeNdjsonStreamClient, createReminderScheduler, createSecretStore, drainStagedGames, exportFile, hasNativePlugin,
  isNativeEngineAvailable, onDeepLink, OAUTH_REDIRECT_PREFIX, resetBackgroundSync, watchAppLifecycle,
} from '../platform';
import { createAssetPackSource } from '../data/puzzlePack';
import type { AppServices } from '../ui/services';
import { createRealServices, type NativeServiceExtras, type RealServicesHandle } from './realServices';

const DB_NAME = 'grandmaster_forge';
const OAUTH_TIMEOUT_MS = 5 * 60_000;

/** Waits for the OAuth redirect deep link after opening the Lichess authorize page in the system browser. */
function openAndWaitForRedirect(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let stop: () => void = () => undefined;
    const timer = setTimeout(() => { stop(); reject(new Error('Lichess sign-in timed out')); }, OAUTH_TIMEOUT_MS);
    stop = onDeepLink((link) => {
      if (!link.startsWith(OAUTH_REDIRECT_PREFIX)) return;
      clearTimeout(timer);
      stop();
      // The browser tab has done its job once it hands us the code.
      void Browser.close().catch(() => undefined);
      resolve(link);
    });
    // Open the authorize page in a real browser tab. window.open is not reliable inside an Android WebView (no multiple
    // windows), so the sign-in page never appeared. Browser.open uses a Chrome custom tab and keeps the app in memory, so
    // the org.grandmasterforge.app://oauth/callback deep link brings the player straight back here.
    void Browser.open({ url }).catch(() => { globalThis.open?.(url, '_blank'); });
  });
}

export async function createNativeServices(): Promise<{ services: AppServices & NativeServiceExtras; handle: RealServicesHandle }> {
  const db = await openCapacitorDb({ sqlite: new SQLiteConnection(CapacitorSQLite), database: DB_NAME });
  await migrate(db);
  const nativeOk = await isNativeEngineAvailable('Stockfish');
  const engine = new EngineBridge({
    ...(nativeOk ? { native: () => createNativeEngine({ engine: 'Stockfish' }) } : {}),
    wasm: wasmEngineFactory(() => new Worker(`${stockfishJsUrl}#${encodeURIComponent(stockfishWasmUrl)}`) as unknown as WorkerLike, { engineVersion: 'stockfish.js 19 lite-single' }),
  });
  const handle = await createRealServices({
    db, engine, nativeEngineConfigured: nativeOk,
    updater: createAppUpdater(),
    secrets: createSecretStore(), http: createCapacitorHttpClient(), connectivity: createConnectivity(),
    openBytes: (bytes) => openSqlJsDb(bytes, { locateFile: () => sqlWasmUrl }),
    watchLifecycle: (cb) => watchAppLifecycle(cb),
    drainStagedGames, resetBackgroundSync,
    notifier: createBackgroundJobNotifier(), // permission request + Cancel / timeout aborts are wired inside createRealServices (H-5)
    // C-4: native NDJSON streaming for bot sparring (the plugin reads the token itself and fixes host + paths). Without the
    // native plugin (older APK) bot sparring reports itself unavailable instead of failing.
    ...(hasNativePlugin('LichessStream') ? { stream: createNativeNdjsonStreamClient() } : {}),
    closeStreams: closeAllLichessStreams,
    // C-3: the pack the build ships inside the app (app/public/packs → <webroot>/packs); a plain fetch of our own asset.
    puzzlePack: { source: createAssetPackSource({ base: import.meta.env.BASE_URL }), yieldMs: 30, startDelayMs: 4000 },
    // H-10: tournament + weekly-backup reminders (inexact local notifications).
    reminders: createReminderScheduler(),
    // C-1: backup / self-report / explanation reports leave the app only through the native exporter.
    exportFile,
    oauthRedirect: { redirectUri: OAUTH_REDIRECT_PREFIX, openAndWait: openAndWaitForRedirect },
    benchmarkOptions: { cores: Math.max(1, globalThis.navigator?.hardwareConcurrency ?? 1) },
  });
  // Page teardown: drop every native stream. (Only streams: a WebView can fire pagehide without dying, and the bot bridge
  // simply reconnects after a drop, whereas dispose() would also stop the lifecycle watcher that freezes the game clock.)
  globalThis.addEventListener?.('pagehide', (e) => { if (!(e as PageTransitionEvent).persisted) void closeAllLichessStreams(); });
  return { services: handle.services, handle };
}
