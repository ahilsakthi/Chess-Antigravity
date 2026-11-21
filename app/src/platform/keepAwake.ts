// Keep the screen on during games (BRD 6.2). Native: KeepAwakePlugin.kt (FLAG_KEEP_SCREEN_ON).
// Off-device: Screen Wake Lock API when the browser supports it; otherwise a no-op.
import { KeepAwake, hasNativePlugin } from './plugins';

interface WakeLockSentinelLike { release(): Promise<void> }
interface WakeLockLike { request(type: 'screen'): Promise<WakeLockSentinelLike> }

let sentinel: WakeLockSentinelLike | null = null;

export async function keepScreenOn(): Promise<void> {
  if (hasNativePlugin('KeepAwake')) { await KeepAwake.keepAwake(); return; }
  const wl = (globalThis.navigator as (Navigator & { wakeLock?: WakeLockLike }) | undefined)?.wakeLock;
  if (wl && !sentinel) {
    try { sentinel = await wl.request('screen'); } catch { sentinel = null; }
  }
}

export async function allowScreenOff(): Promise<void> {
  if (hasNativePlugin('KeepAwake')) { await KeepAwake.allowSleep(); return; }
  const s = sentinel;
  sentinel = null;
  if (s) await s.release().catch(() => undefined);
}
