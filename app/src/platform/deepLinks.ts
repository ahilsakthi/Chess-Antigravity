// Lichess OAuth2 PKCE redirect (org.grandmasterforge.app://oauth/callback, BRD 8). The manifest routes the URL to
// MainActivity; delivering it to JS needs @capacitor/app ("appUrlOpen" + getLaunchUrl). Without that plugin
// `available` is false and the LICHESS sign-in screen must say sign-in is unavailable in this build.
import { OAUTH_REDIRECT_URI } from '../shared/oauthRedirect';
import { AppPlugin, hasNativePlugin } from './plugins';

export const OAUTH_REDIRECT_PREFIX = OAUTH_REDIRECT_URI;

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

/**
 * Share-to-app (FR-LICH-05): MainActivity turns an Android SEND intent (text/plain or a .pgn stream) into the VIEW URL
 * `grandmasterforge://import?pgn=<url-encoded PGN text>`, which arrives like any deep link. Returns the PGN text, or
 * null when the URL is not a share. Only PGN-looking text is accepted (it still goes through the normal import checks).
 */
export const SHARE_IMPORT_PREFIX = 'grandmasterforge://import';
export const MAX_SHARED_PGN_CHARS = 200_000;
export function parseSharedPgnUrl(url: string): string | null {
  if (!url.startsWith(SHARE_IMPORT_PREFIX)) return null;
  const q = url.indexOf('?');
  if (q < 0) return null;
  const raw = new URLSearchParams(url.slice(q + 1)).get('pgn');
  if (!raw) return null;
  const text = raw.length > MAX_SHARED_PGN_CHARS ? raw.slice(0, MAX_SHARED_PGN_CHARS) : raw;
  return /\[\s*Event\b|\b1\.\s*[a-hNBRQKO]/.test(text) ? text : null;
}
