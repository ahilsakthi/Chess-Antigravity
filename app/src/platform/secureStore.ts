// SecretStore (app/src/shared/platform.ts) backed by SecureStorePlugin.kt (Android Keystore AES-GCM).
// Invariant 4: secrets never go to SQLite, logs, backups or WebView storage. Off-device (desktop dev /
// Playwright) there is no secure storage, so we fall back to process memory only — never Web Storage.
import type { SecretStore } from '../shared/platform';
import { SecureStore, hasNativePlugin } from './plugins';

const KEY_RE = /^[A-Za-z0-9._-]{1,64}$/;
function checkKey(key: string): void {
  if (!KEY_RE.test(key)) throw new Error('secret key must match [A-Za-z0-9._-]{1,64}');
}

export function createNativeSecretStore(): SecretStore & { clearAll(): Promise<void> } {
  return {
    async get(key) { checkKey(key); return (await SecureStore.get({ key })).value ?? null; },
    async set(key, value) { checkKey(key); await SecureStore.set({ key, value }); },
    async remove(key) { checkKey(key); await SecureStore.remove({ key }); },
    /** FR-DATA-03: wipes every secret and the Keystore key. */
    async clearAll() { await SecureStore.clear(); },
  };
}

/** Non-persistent store for non-Android runs (secrets vanish on reload, by design). */
export function createMemorySecretStore(): SecretStore & { clearAll(): Promise<void> } {
  const m = new Map<string, string>();
  return {
    async get(key) { checkKey(key); return m.get(key) ?? null; },
    async set(key, value) { checkKey(key); m.set(key, value); },
    async remove(key) { checkKey(key); m.delete(key); },
    async clearAll() { m.clear(); },
  };
}

export function createSecretStore(): SecretStore & { clearAll(): Promise<void> } {
  return hasNativePlugin('SecureStore') ? createNativeSecretStore() : createMemorySecretStore();
}
