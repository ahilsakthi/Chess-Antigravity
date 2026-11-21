// Connectivity port (app/src/shared/platform.ts) used to pause Lichess features offline (Invariant 6).
// Uses @capacitor/network when installed, else navigator.onLine (reliable enough in Android WebView).
import type { Connectivity } from '../shared/platform';
import { NetworkPlugin, hasNativePlugin } from './plugins';

export function createConnectivity(): Connectivity {
  return {
    async isOnline() {
      if (hasNativePlugin('Network')) {
        try { return (await NetworkPlugin.getStatus()).connected; } catch { /* fall through */ }
      }
      return typeof navigator === 'undefined' ? true : navigator.onLine;
    },
  };
}
