// Lichess OAuth2 PKCE redirect (grandmasterforge://oauth/callback, BRD 8). The manifest routes the URL to
// MainActivity; delivering it to JS needs @capacitor/app ("appUrlOpen" + getLaunchUrl). Without that plugin
// `available` is false and the LICHESS sign-in screen must say sign-in is unavailable in this build.
import { AppPlugin, hasNativePlugin } from './plugins';

export const OAUTH_REDIRECT_PREFIX = 'grandmasterforge://oauth/callback';

export function deepLinksAvailable(): boolean {
  return hasNativePlugin('App');
}

/** Calls cb for the launch URL (cold start) and for every later deep link. Returns an unsubscribe fn. */
export function onDeepLink(cb: (url: string) => void): () => void {
  if (!deepLinksAvailable()) return () => undefined;
  let stopped = false;
  let remove: (() => Promise<void>) | null = null;
  void AppPlugin.getLaunchUrl().then((r) => { if (!stopped && r?.url) cb(r.url); }).catch(() => undefined);
  void AppPlugin.addListener('appUrlOpen', (e) => { if (!stopped) cb(e.url); }).then((h) => {
    if (stopped) void h.remove(); else remove = () => h.remove();
  });
  return () => { stopped = true; void remove?.(); };
}
