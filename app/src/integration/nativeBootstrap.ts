// Android (Capacitor) wiring for the real services. Loaded only when Capacitor.isNativePlatform() is true
// (main.tsx imports this module dynamically, so the plain-browser demo never loads native adapters).
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import stockfishJsUrl from 'stockfish/bin/stockfish-19-lite-single.js?url';
import stockfishWasmUrl from 'stockfish/bin/stockfish-19-lite-single.wasm?url';
import { openCapacitorDb } from '../data/capacitorDb';
import { migrate } from '../data/migrate';
import { openSqlJsDb } from '../data/sqljsDb';
import { EngineBridge } from '../engine/engineBridge';
import { wasmEngineFactory, type WorkerLike } from '../engine/wasmEngine';
import {
  createBackgroundJobNotifier, createCapacitorHttpClient, createConnectivity, createNativeEngine, createSecretStore,
  drainStagedGames, isNativeEngineAvailable, onDeepLink, OAUTH_REDIRECT_PREFIX, resetBackgroundSync, watchAppLifecycle,
} from '../platform';
import type { AppServices } from '../ui/services';
import { createRealServices, type RealServicesHandle } from './realServices';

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
      resolve(link);
    });
    // External https URLs leave the WebView: Capacitor hands them to the system browser.
    globalThis.open?.(url, '_blank');
  });
}

export async function createNativeServices(): Promise<{ services: AppServices; handle: RealServicesHandle }> {
  const db = await openCapacitorDb({ sqlite: new SQLiteConnection(CapacitorSQLite), database: DB_NAME });
  await migrate(db);
  const nativeOk = await isNativeEngineAvailable('Stockfish');
  const engine = new EngineBridge({
    ...(nativeOk ? { native: () => createNativeEngine({ engine: 'Stockfish' }) } : {}),
    wasm: wasmEngineFactory(() => new Worker(`${stockfishJsUrl}#${encodeURIComponent(stockfishWasmUrl)}`) as unknown as WorkerLike, { engineVersion: 'stockfish.js 19 lite-single' }),
  });
  const handle = await createRealServices({
    db, engine, nativeEngineConfigured: nativeOk,
    secrets: createSecretStore(), http: createCapacitorHttpClient(), connectivity: createConnectivity(),
    openBytes: (bytes) => openSqlJsDb(bytes, { locateFile: () => sqlWasmUrl }),
    watchLifecycle: (cb) => watchAppLifecycle(cb),
    drainStagedGames, resetBackgroundSync,
    notifier: createBackgroundJobNotifier(),
    oauthRedirect: { redirectUri: OAUTH_REDIRECT_PREFIX, openAndWait: openAndWaitForRedirect },
    benchmarkOptions: { cores: Math.max(1, globalThis.navigator?.hardwareConcurrency ?? 1) },
  });
  return { services: handle.services, handle };
}
