// Android platform adapters (ANDROID workstream). The integrator wires these into the app at start-up;
// domain code keeps depending only on app/src/shared/platform.ts interfaces.
export { createCapacitorHttpClient, HttpTransportError } from './capacitorHttp';
export { createSecretStore, createNativeSecretStore, createMemorySecretStore } from './secureStore';
export {
  createNativeEngine, isNativeEngineAvailable,
  NativeEngineCrashedError, NativeEngineUnavailableError, NativeEngineTimeoutError,
  type NativeEngineOptions,
} from './nativeEngine';
export { watchAppLifecycle, type LifecycleCallbacks } from './lifecycle';
export { onDeepLink, deepLinksAvailable, OAUTH_REDIRECT_PREFIX } from './deepLinks';
export { createBackgroundJobNotifier, type BackgroundJobNotifier, type JobProgress } from './analysisService';
export {
  configureBackgroundSync, setBackgroundSyncCursor, getBackgroundSyncStatus, resetBackgroundSync,
  drainStagedGames, splitNdjson, backgroundSyncAvailable, type BackgroundSyncSettings, type DrainResult,
} from './syncStaging';
export { exportFile, exportTextFile, pickFile, backupFileName, nativeFileExportAvailable, BACKUP_MIME } from './backupShare';
export { createNativeNdjsonStreamClient, parseLichessStreamUrl } from './lichessStream';
export { keepScreenOn, allowScreenOff } from './keepAwake';
export { createConnectivity } from './connectivity';
export { isNative, hasNativePlugin } from './plugins';
