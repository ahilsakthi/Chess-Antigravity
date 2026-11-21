// Bot sparring bridge (FR-LICH-09, Invariant 5): the player's normal Lichess account challenges a
// Lichess BOT account and plays through the Board API. The player's account is never converted to
// a BOT account (the account-upgrade endpoint is not referenced anywhere in app/src). Takebacks are
// never offered or accepted (Invariant 2). All in-app analysis is locked while any game is ongoing.
//
// ENDPOINTS FROM MEMORY — verify against https://lichess.org/api docs in CI:
//   GET  /api/user/{username}                       → { id, username, title: 'BOT' | ... }
//   POST /api/challenge/{username}                  form: rated, clock.limit, clock.increment, color, variant
//   GET  /api/board/game/stream/{gameId}            NDJSON: gameFull, gameState, chatLine, opponentGone
//   POST /api/board/game/{gameId}/move/{uci}
//   POST /api/board/game/{gameId}/resign | /abort
import type { Db, HttpRequest } from '../shared/platform';
import { LICHESS_HOST, LichessError, LichessHttpError, NotSignedInError, bearer, formEncode, safePath } from './common';
import type { LichessQueue } from './queue';

const USER_URL = (u: string) => `${LICHESS_HOST}/api/user/${encodeURIComponent(u)}`;
export const CHALLENGE_URL = (u: string) => `${LICHESS_HOST}/api/challenge/${encodeURIComponent(u)}`;
export const BOARD_STREAM_URL = (id: string) => `${LICHESS_HOST}/api/board/game/stream/${encodeURIComponent(id)}`;
export const BOARD_MOVE_URL = (id: string, uci: string) => `${LICHESS_HOST}/api/board/game/${encodeURIComponent(id)}/move/${encodeURIComponent(uci)}`;
export const BOARD_RESIGN_URL = (id: string) => `${LICHESS_HOST}/api/board/game/${encodeURIComponent(id)}/resign`;
export const BOARD_ABORT_URL = (id: string) => `${LICHESS_HOST}/api/board/game/${encodeURIComponent(id)}/abort`;

export class BotBridgeDisabledError extends LichessError { constructor() { super('Bot sparring is switched off in Settings'); } }
export class MissingScopeError extends LichessError { constructor(scope: string) { super(`Sign in again with bot sparring enabled (missing ${scope})`); } }
export class NotABotError extends LichessError { constructor(u: string) { super(`${u} is not a Lichess BOT account; only bots can be challenged from the app`); } }
export class LiveGameAnalysisBlockedError extends LichessError {
  constructor(reason: string) { super(`Analysis is locked: ${reason}`); }
}

// ------------------------------------------------------------------ streaming port
/**
 * Long-lived NDJSON GET. The shared HttpClient returns whole bodies only, so ANDROID provides a native
 * streaming implementation. Game streams are exempt from the single-flight queue (they stay open for
 * the whole game); every other bridge call (moves, challenge, resign) goes through the queue.
 */
export interface LineStream { close(): void; readonly done: Promise<void>; }
export interface NdjsonStreamClient { open(req: HttpRequest, onLine: (line: string) => void): LineStream; }

// ------------------------------------------------------------------ live-game guard
export interface LiveGameContext {
  /** True unless the opponent is a verified Lichess BOT. Unknown ⇒ true (fail closed). */
  isLiveHumanGame: boolean;
  ongoing: boolean;
}
const registry = new Set<LiveGameContext>();

/**
 * Used by the UI and analysis entry points before showing ANY engine output.
 * Throws for an ongoing game (bot games: FR-LICH-09 lock; human games: Invariant 5) and whenever a
 * live human game is registered as ongoing.
 */
export function assertNoAnalysisForLiveHumanGames(ctx?: LiveGameContext | null): void {
  if (ctx?.ongoing) throw new LiveGameAnalysisBlockedError(ctx.isLiveHumanGame ? 'live game against a human' : 'bot game in progress');
  for (const s of registry) {
    if (s.ongoing && s.isLiveHumanGame) throw new LiveGameAnalysisBlockedError('live game against a human');
  }
}
/** True while any Lichess game started through the bridge is still in progress. */
export function hasOngoingLichessGame(): boolean {
  for (const s of registry) if (s.ongoing) return true;
  return false;
}

// ------------------------------------------------------------------ session
export interface BoardPlayer { id?: string; name?: string; title?: string | null; rating?: number; aiLevel?: number; }
export interface BotGameState {
  moves: string[];
  wtimeMs: number;
  btimeMs: number;
  status: string;
  winner?: 'white' | 'black';
}
export interface BotGameHandlers {
  /** Opponent's moves arrive here; the caller persists them (DATA) before rendering. */
  onState?: (s: BotGameState, session: BotGameSession) => void;
  onEnd?: (s: BotGameState, session: BotGameSession) => void;
  onError?: (e: Error, session: BotGameSession) => void;
}

export class BotGameSession implements LiveGameContext {
  isLiveHumanGame = true;
  ongoing = true;
  myColor: 'white' | 'black' | null = null;
  opponent: BoardPlayer | null = null;
  lastState: BotGameState | null = null;
  stream: LineStream | null = null;
  constructor(readonly gameId: string) {}
  /** FR-LICH-09: always true while ongoing, for bot games too. */
  get analysisLocked(): boolean { return this.ongoing; }
}

export interface BotBridgeDeps {
  queue: LichessQueue;
  stream: NdjsonStreamClient;
  db: Db;
  getToken: () => Promise<string | null>;
  /** Settings switch; board:play/challenge:write are only requested when this is on. */
  enabled: boolean;
}

export interface ChallengeOptions { initialSec: number; incrementSec: number; color?: 'white' | 'black' | 'random'; }

export class BotBridge {
  constructor(private readonly deps: BotBridgeDeps) {}

  private async auth(): Promise<{ token: string; username: string }> {
    if (!this.deps.enabled) throw new BotBridgeDisabledError();
    const token = await this.deps.getToken();
    const link = await this.deps.db.get<{ lichess_username: string; scopes: string }>('SELECT lichess_username, scopes FROM lichess_link WHERE id = 1');
    if (!token || !link) throw new NotSignedInError();
    const scopes = JSON.parse(link.scopes) as string[];
    for (const s of ['board:play', 'challenge:write']) if (!scopes.includes(s)) throw new MissingScopeError(s);
    return { token, username: link.lichess_username };
  }

  /** Refuses anything that is not a Lichess BOT account. */
  async verifyBot(username: string): Promise<BoardPlayer> {
    const url = USER_URL(username);
    const res = await this.deps.queue.send({ method: 'GET', url, headers: { Accept: 'application/json' } }, { priority: 'INTERACTIVE' });
    if (res.status === 404) throw new NotABotError(username);
    if (res.status !== 200) throw new LichessHttpError(res.status, safePath(url));
    const user = JSON.parse(res.body) as { id?: string; username?: string; title?: string; disabled?: boolean };
    if (user.title !== 'BOT' || user.disabled) throw new NotABotError(username);
    return { id: user.id, name: user.username, title: user.title };
  }

  /** Casual challenge to a verified bot. Returns the challenge id (= game id once accepted). */
  async challengeBot(username: string, opts: ChallengeOptions): Promise<{ challengeId: string; bot: BoardPlayer }> {
    const { token } = await this.auth();
    const bot = await this.verifyBot(username);
    const url = CHALLENGE_URL(username);
    const res = await this.deps.queue.send({
      method: 'POST', url,
      headers: { ...bearer(token), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: formEncode({
        rated: false, 'clock.limit': opts.initialSec, 'clock.increment': opts.incrementSec,
        color: opts.color ?? 'random', variant: 'standard',
      }),
    }, { priority: 'INTERACTIVE' });
    if (res.status !== 200 && res.status !== 201) throw new LichessHttpError(res.status, safePath(url));
    const json = JSON.parse(res.body) as { id?: string; challenge?: { id: string } };
    const challengeId = json.challenge?.id ?? json.id;
    if (!challengeId) throw new LichessError('Lichess did not return a challenge id');
    return { challengeId, bot };
  }

  /** Opens the Board API game stream. The session stays "live human" until gameFull proves a BOT opponent. */
  async startGame(gameId: string, handlers: BotGameHandlers = {}): Promise<BotGameSession> {
    const { token, username } = await this.auth();
    const session = new BotGameSession(gameId);
    registry.add(session);
    const me = username.toLowerCase();
    const end = (s: BotGameState) => {
      if (!session.ongoing) return;
      session.ongoing = false;
      registry.delete(session);
      session.stream?.close();
      handlers.onEnd?.(s, session);
    };
    const toState = (raw: { moves?: string; wtime?: number; btime?: number; status?: string; winner?: 'white' | 'black' }): BotGameState => ({
      moves: (raw.moves ?? '').split(' ').filter(Boolean), wtimeMs: raw.wtime ?? 0, btimeMs: raw.btime ?? 0,
      status: raw.status ?? 'started', winner: raw.winner,
    });
    const onLine = (line: string) => {
      if (!line.trim()) return; // keep-alive
      let ev: { type?: string; white?: BoardPlayer; black?: BoardPlayer; state?: Record<string, unknown> } & Record<string, unknown>;
      try { ev = JSON.parse(line); } catch { return; }
      if (ev.type === 'gameFull') {
        const white = ev.white ?? {}; const black = ev.black ?? {};
        session.myColor = white.id?.toLowerCase() === me ? 'white' : black.id?.toLowerCase() === me ? 'black' : null;
        session.opponent = session.myColor === 'white' ? black : session.myColor === 'black' ? white : null;
        if (!session.myColor || session.opponent?.title !== 'BOT') {
          // Never continue a game that is not against a BOT (Invariant 5): abort and close.
          session.isLiveHumanGame = true;
          void this.deps.queue.trySend({ method: 'POST', url: BOARD_ABORT_URL(gameId), headers: bearer(token) });
          handlers.onError?.(new NotABotError(session.opponent?.name ?? 'opponent'), session);
          end({ moves: [], wtimeMs: 0, btimeMs: 0, status: 'aborted' });
          return;
        }
        session.isLiveHumanGame = false;
        const st = toState(ev.state as never);
        session.lastState = st;
        handlers.onState?.(st, session);
        if (st.status !== 'started' && st.status !== 'created') end(st);
      } else if (ev.type === 'gameState') {
        if (session.isLiveHumanGame) return; // ignore anything before a verified gameFull
        const st = toState(ev as never);
        session.lastState = st;
        handlers.onState?.(st, session);
        if (st.status !== 'started' && st.status !== 'created') end(st);
      }
    };
    session.stream = this.deps.stream.open(
      { method: 'GET', url: BOARD_STREAM_URL(gameId), headers: { ...bearer(token), Accept: 'application/x-ndjson' } }, onLine);
    session.stream.done.then(
      () => { if (session.ongoing) end(session.lastState ?? { moves: [], wtimeMs: 0, btimeMs: 0, status: 'unknownFinish' }); },
      (e: unknown) => { handlers.onError?.(e instanceof Error ? e : new LichessError('stream failed'), session); end(session.lastState ?? { moves: [], wtimeMs: 0, btimeMs: 0, status: 'unknownFinish' }); },
    );
    return session;
  }

  /**
   * Sends the player's move. `persist` MUST commit the move to SQLite (transaction) first —
   * Invariant 2: committed before the reply is requested. No takeback path exists.
   */
  async sendMove(session: BotGameSession, uci: string, persist: () => Promise<void>): Promise<void> {
    if (!session.ongoing || session.isLiveHumanGame) throw new LichessError('No bot game in progress');
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new LichessError('Invalid move');
    const { token } = await this.auth();
    await persist();
    const url = BOARD_MOVE_URL(session.gameId, uci);
    const res = await this.deps.queue.send({ method: 'POST', url, headers: bearer(token) }, { priority: 'INTERACTIVE' });
    if (res.status !== 200) throw new LichessHttpError(res.status, safePath(url));
  }

  async resign(session: BotGameSession): Promise<void> {
    const { token } = await this.auth();
    const url = BOARD_RESIGN_URL(session.gameId);
    const res = await this.deps.queue.send({ method: 'POST', url, headers: bearer(token) }, { priority: 'INTERACTIVE' });
    if (res.status !== 200) throw new LichessHttpError(res.status, safePath(url));
  }
}
