// Lichess OAuth2 PKCE public client (FR-LICH-01, Invariant 4).
// Token lives ONLY in SecretStore under 'lichess_token'. SQLite gets the username/scopes/expiry only.
// Nothing here logs; error messages never include tokens, codes or verifiers.
import type { Db, SecretStore, TimeSource } from '../shared/platform';
import { systemTime } from '../shared/platform';
import {
  LICHESS_HOST, LICHESS_TOKEN_KEY, LichessError, LichessHttpError, bearer, formEncode, isoPlusMs, safePath, withQuery,
} from './common';
import type { LichessQueue } from './queue';

export { LICHESS_TOKEN_KEY } from './common';
/** SecretStore key holding the in-progress PKCE verifier + state (survives the app being killed while the browser is open). */
export const LICHESS_OAUTH_PENDING_KEY = 'lichess_oauth_pending';

export const AUTHORIZE_URL = `${LICHESS_HOST}/oauth`;
export const TOKEN_URL = `${LICHESS_HOST}/api/token`;
export const ACCOUNT_URL = `${LICHESS_HOST}/api/account`;

export const BASE_SCOPES = ['study:read', 'study:write'] as const;
export const BOT_BRIDGE_SCOPES = ['board:play', 'challenge:write'] as const;

export class OAuthStateError extends LichessError { constructor() { super('Sign-in was not started by this app (state mismatch). Please try again.'); } }
export class OAuthDeniedError extends LichessError { constructor(reason: string) { super(`Lichess sign-in was cancelled (${reason})`); } }

export interface OAuthConfig {
  clientId: string;
  /** Custom scheme / app link registered by ANDROID, e.g. `gmforge://oauth/lichess`. */
  redirectUri: string;
  /** Request board:play + challenge:write (FR-LICH-09) only when the bot bridge is enabled. */
  botBridge?: boolean;
}

export interface LichessOAuthDeps {
  queue: LichessQueue;
  secrets: SecretStore;
  db: Db;
  config: OAuthConfig;
  time?: TimeSource;
  randomBytes?: (n: number) => Uint8Array;
}

export interface LinkedAccount { username: string; scopes: string[]; tokenExpiresAt: string | null; }

// ------------------------------------------------------------------ PKCE primitives
export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const defaultRandom = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** RFC 7636 §4.1: 32 random bytes → 43-char base64url verifier. */
export function generateCodeVerifier(randomBytes: (n: number) => Uint8Array = defaultRandom): string {
  return base64UrlEncode(randomBytes(32));
}

/** RFC 7636 §4.2 S256: BASE64URL(SHA256(ASCII(code_verifier))). */
export async function codeChallengeS256(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

export function scopesFor(botBridge: boolean): string[] {
  return botBridge ? [...BASE_SCOPES, ...BOT_BRIDGE_SCOPES] : [...BASE_SCOPES];
}

export function buildAuthorizeUrl(p: { clientId: string; redirectUri: string; codeChallenge: string; state: string; scopes: string[] }): string {
  return withQuery(AUTHORIZE_URL, {
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    code_challenge_method: 'S256',
    code_challenge: p.codeChallenge,
    scope: p.scopes.join(' '),
    state: p.state,
  });
}

// ------------------------------------------------------------------ client
interface Pending { state: string; verifier: string; scopes: string[]; }

export class LichessOAuth {
  private readonly time: TimeSource;
  private readonly random: (n: number) => Uint8Array;

  constructor(private readonly deps: LichessOAuthDeps) {
    this.time = deps.time ?? systemTime;
    this.random = deps.randomBytes ?? defaultRandom;
  }

  /** Step 1: returns the URL to open in the system browser (Custom Tab). */
  async beginSignIn(): Promise<{ url: string; state: string }> {
    const verifier = generateCodeVerifier(this.random);
    const state = base64UrlEncode(this.random(16));
    const scopes = scopesFor(!!this.deps.config.botBridge);
    const pending: Pending = { state, verifier, scopes };
    await this.deps.secrets.set(LICHESS_OAUTH_PENDING_KEY, JSON.stringify(pending));
    const url = buildAuthorizeUrl({
      clientId: this.deps.config.clientId, redirectUri: this.deps.config.redirectUri,
      codeChallenge: await codeChallengeS256(verifier), state, scopes,
    });
    return { url, state };
  }

  /** Step 2: called with the redirect URL Android hands back. Verifies state, exchanges code, links the account. */
  async completeSignIn(callbackUrl: string): Promise<LinkedAccount> {
    const params = new URL(callbackUrl).searchParams;
    const raw = await this.deps.secrets.get(LICHESS_OAUTH_PENDING_KEY);
    const pending: Pending | null = raw ? (JSON.parse(raw) as Pending) : null;
    const state = params.get('state');
    if (!pending || !state || state !== pending.state) {
      await this.deps.secrets.remove(LICHESS_OAUTH_PENDING_KEY);
      throw new OAuthStateError();
    }
    await this.deps.secrets.remove(LICHESS_OAUTH_PENDING_KEY);
    const err = params.get('error');
    if (err) throw new OAuthDeniedError(err);
    const code = params.get('code');
    if (!code) throw new OAuthDeniedError('no code');

    const res = await this.deps.queue.send({
      method: 'POST', url: TOKEN_URL,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: formEncode({
        grant_type: 'authorization_code', code, code_verifier: pending.verifier,
        redirect_uri: this.deps.config.redirectUri, client_id: this.deps.config.clientId,
      }),
    }, { priority: 'INTERACTIVE' });
    if (res.status !== 200) throw new LichessHttpError(res.status, safePath(TOKEN_URL));
    const tok = JSON.parse(res.body) as { access_token?: string; expires_in?: number };
    if (!tok.access_token) throw new LichessError('Lichess did not return a token');
    await this.deps.secrets.set(LICHESS_TOKEN_KEY, tok.access_token);

    const acc = await this.deps.queue.send(
      { method: 'GET', url: ACCOUNT_URL, headers: { ...bearer(tok.access_token), Accept: 'application/json' } },
      { priority: 'INTERACTIVE' },
    );
    if (acc.status !== 200) {
      await this.deps.secrets.remove(LICHESS_TOKEN_KEY);
      throw new LichessHttpError(acc.status, safePath(ACCOUNT_URL));
    }
    const account = JSON.parse(acc.body) as { username?: string; id?: string };
    const username = account.username ?? account.id;
    if (!username) throw new LichessError('Lichess account has no username');
    const expiresAt = typeof tok.expires_in === 'number' ? isoPlusMs(this.time.nowMs(), tok.expires_in * 1000) : null;

    // Re-linking the same user keeps last_game_sync_ms; a different user starts fresh.
    const prev = await this.deps.db.get<{ lichess_username: string }>('SELECT lichess_username FROM lichess_link WHERE id = 1');
    if (prev && prev.lichess_username.toLowerCase() === username.toLowerCase()) {
      await this.deps.db.run(
        'UPDATE lichess_link SET lichess_username = ?, scopes = ?, token_expires_at = ?, linked_at = ? WHERE id = 1',
        [username, JSON.stringify(pending.scopes), expiresAt, this.time.nowIso()],
      );
    } else {
      await this.deps.db.run('DELETE FROM lichess_link WHERE id = 1');
      await this.deps.db.run(
        'INSERT INTO lichess_link (id, lichess_username, scopes, token_expires_at, last_game_sync_ms, linked_at) VALUES (1, ?, ?, ?, 0, ?)',
        [username, JSON.stringify(pending.scopes), expiresAt, this.time.nowIso()],
      );
    }
    return { username, scopes: pending.scopes, tokenExpiresAt: expiresAt };
  }

  /** Current token, or null when not signed in or expired. */
  async getToken(): Promise<string | null> {
    const token = await this.deps.secrets.get(LICHESS_TOKEN_KEY);
    if (!token) return null;
    const link = await this.deps.db.get<{ token_expires_at: string | null }>('SELECT token_expires_at FROM lichess_link WHERE id = 1');
    if (link?.token_expires_at && Date.parse(link.token_expires_at) <= this.time.nowMs()) return null;
    return token;
  }

  async getLinkedAccount(): Promise<LinkedAccount | null> {
    const row = await this.deps.db.get<{ lichess_username: string; scopes: string; token_expires_at: string | null }>(
      'SELECT lichess_username, scopes, token_expires_at FROM lichess_link WHERE id = 1');
    if (!row) return null;
    return { username: row.lichess_username, scopes: JSON.parse(row.scopes) as string[], tokenExpiresAt: row.token_expires_at };
  }

  /**
   * Sign out (also used by FR-DATA-03 "delete all data"): best-effort revoke at Lichess, then
   * always erase the secret and the lichess_link row, even when offline.
   */
  async signOut(): Promise<{ revoked: boolean }> {
    const token = await this.deps.secrets.get(LICHESS_TOKEN_KEY);
    let revoked = false;
    if (token) {
      const res = await this.deps.queue.trySend(
        { method: 'DELETE', url: TOKEN_URL, headers: bearer(token) }, { priority: 'INTERACTIVE', timeoutMs: 10_000 });
      revoked = !!res && res.status >= 200 && res.status < 300;
    }
    await this.deps.secrets.remove(LICHESS_TOKEN_KEY);
    await this.deps.secrets.remove(LICHESS_OAUTH_PENDING_KEY);
    await this.deps.db.run('DELETE FROM lichess_link WHERE id = 1');
    return { revoked };
  }
}
