// The Lichess OAuth redirect URI must be a scheme Lichess accepts, and the app's JS and the Android manifest must
// agree on it: if they drift, sign-in opens Lichess in the browser and the redirect never comes back.
//
// Lichess (lila, oauth Protocol.RedirectUri) allows http, https, ionic, capacitor and a short list of app schemes,
// plus any scheme that contains a dot. A scheme without a dot is answered with
// "Bad authorization request: exotic redirect_uri scheme not allowed (use reverse domain notation like com.example://)".
// That is exactly what v1.0.13 shipped, so this test locks the rule and the two sides together.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { OAUTH_REDIRECT_URI } from '../../src/shared/oauthRedirect';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const manifest = readFileSync(join(REPO, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
const buildGradle = readFileSync(join(REPO, 'android/app/build.gradle'), 'utf8');

const APPLICATION_ID = /applicationId\s+"([^"]+)"/.exec(buildGradle)?.[1] ?? '';
const uri = new URL(OAUTH_REDIRECT_URI);
const scheme = uri.protocol.replace(':', '');
const host = uri.hostname;
const path = uri.pathname;

describe('Lichess redirect URI (FR-LICH-01)', () => {
  test('the scheme is a reverse-domain name, which is what Lichess accepts', () => {
    expect(scheme).toContain('.');
    expect(scheme.split('.').length).toBeGreaterThanOrEqual(2);
    // Reverse-domain notation: the app's own package id, so no other app can claim the scheme.
    expect(scheme).toBe(APPLICATION_ID);
  });

  test('the manifest routes the same scheme, host and path back into the app', () => {
    const filter = manifest.slice(manifest.indexOf('android:name="android.intent.action.VIEW"'));
    expect(manifest).toContain(`android:scheme="${scheme}"`);
    expect(manifest).toContain(`android:host="${host}"`);
    expect(manifest).toContain(`android:path="${path}"`);
    expect(filter).toContain('android.intent.category.BROWSABLE');
  });

  test('the app no longer uses the scheme Lichess rejected', () => {
    expect(scheme).not.toBe('grandmasterforge');
    expect(manifest).not.toContain('android:scheme="grandmasterforge"');
  });
});
