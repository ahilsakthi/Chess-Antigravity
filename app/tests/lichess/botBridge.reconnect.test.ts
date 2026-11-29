// M-3 / C-4 (TS side): a dropped stream must NOT lift the analysis lock. The bridge reconnects with backoff, asks
// /api/account/playing, resyncs from gameFull, and only a terminal state or "no longer playing" ends the session.
import { LichessQueue } from '../../src/lichess/queue';
import {
  BotBridge, DEFAULT_RECONNECT_BACKOFF_MS, hasOngoingLichessGame, assertNoAnalysisForLiveHumanGames, LiveGameAnalysisBlockedError,
  type BotConnection, type BotGameState,
} from '../../src/lichess/botBridge';
import type { HttpRequest, LineStream, NdjsonStreamClient } from '../../src/shared/platform';
import { freshDb } from '../shared/testDb';
import { FakeClock, MockHttp, flush, json } from './helpers';

class Stream implements LineStream {
  closed = false;
  done: Promise<void>;
  private res!: () => void; private rej!: (e: Error) => void;
  constructor(readonly req: HttpRequest, readonly onLine: (l: string) => void) { this.done = new Promise((a, b) => { this.res = a; this.rej = b; }); this.done.catch(() => undefined); }
  close() { this.closed = true; this.res(); }
  fail(msg = 'lichess stream ended: timeout') { this.rej(new Error(msg)); }
}
class MultiStream implements NdjsonStreamClient {
  opens: Stream[] = [];
  open(req: HttpRequest, onLine: (l: string) => void) { const s = new Stream(req, onLine); this.opens.push(s); return s; }
  get last() { return this.opens[this.opens.length - 1]!; }
}

const gameFull = (moves = '', status = 'started', winner?: string) => JSON.stringify({
  type: 'gameFull', id: 'game0001', white: { id: 'ahil', name: 'Ahil' }, black: { id: 'maia1', name: 'maia1', title: 'BOT' },
  state: { type: 'gameState', moves, wtime: 600000, btime: 600000, status, ...(winner ? { winner } : {}) },
});

async function setup(playing: () => ReturnType<typeof json> | Promise<ReturnType<typeof json>>) {
  const clock = new FakeClock();
  const db = await freshDb();
  await db.run('INSERT INTO lichess_link (id, lichess_username, scopes) VALUES (1, ?, ?)', ['Ahil', JSON.stringify(['board:play', 'challenge:write'])]);
  const http = new MockHttp().on('https://lichess.org/api/account/playing', () => playing());
  const queue = new LichessQueue({ http, time: clock, scheduler: clock });
  const stream = new MultiStream();
  const bridge = new BotBridge({ queue, stream, db, getToken: async () => 'tok', enabled: true, scheduler: clock });
  const states: string[][] = []; const ended: BotGameState[] = []; const conn: BotConnection[] = []; const errors: string[] = [];
  const session = await bridge.startGame('game0001', {
    onState: (s) => states.push(s.moves), onEnd: (s) => ended.push(s), onConnection: (c) => conn.push(c), onError: (e) => errors.push(e.message),
  });
  return { clock, http, stream, bridge, session, states, ended, conn, errors };
}
const playingNow = json(200, { nowPlaying: [{ gameId: 'game0001', fullId: 'game0001abcd' }] });
const notPlaying = json(200, { nowPlaying: [] });

describe('bot bridge reconnect + lock lifetime (M-3)', () => {
  test('a stream drop keeps the lock, reconnects after the backoff and resyncs from gameFull', async () => {
    const t = await setup(() => playingNow);
    t.stream.last.onLine(gameFull('e2e4'));
    expect(t.session.isLiveHumanGame).toBe(false);
    t.stream.last.fail();
    await flush();
    expect(t.session.ongoing).toBe(true);
    expect(t.session.connection).toBe('RECONNECTING');
    expect(hasOngoingLichessGame()).toBe(true);
    expect(() => assertNoAnalysisForLiveHumanGames(t.session)).toThrow(LiveGameAnalysisBlockedError);
    expect(t.stream.opens).toHaveLength(1);

    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS[0]! - 1);
    expect(t.stream.opens).toHaveLength(1); // not yet
    await t.clock.advance(1);
    expect(t.http.calls.filter((c) => c.url === 'https://lichess.org/api/account/playing')).toHaveLength(1);
    expect(t.stream.opens).toHaveLength(2);
    t.stream.last.onLine(gameFull('e2e4 e7e5'));
    expect(t.session.connection).toBe('OPEN');
    expect(t.session.reconnects).toBe(0);
    expect(t.states.at(-1)).toEqual(['e2e4', 'e7e5']); // whole game resynced from gameFull
    expect(t.conn).toEqual(['RECONNECTING', 'OPEN']);
    expect(t.ended).toEqual([]);
    t.bridge.dispose();
  });

  test('cannot confirm (offline / 5xx): the lock stays and the delay backs off up to the cap', async () => {
    let answer: 'down' | 'playing' = 'down';
    const t = await setup(() => (answer === 'down' ? json(503, {}) : playingNow));
    t.stream.last.onLine(gameFull());
    t.stream.last.fail();
    await flush();
    const asked = () => t.http.calls.filter((c) => c.url.endsWith('/api/account/playing')).length;
    let elapsed = 0;
    for (const [i, d] of DEFAULT_RECONNECT_BACKOFF_MS.entries()) {
      await t.clock.advance(d);
      elapsed += d;
      expect(asked(), `attempt ${i + 1}`).toBe(i + 1);
      expect(t.stream.opens).toHaveLength(1); // never reopened while unconfirmed
      expect(t.session.ongoing).toBe(true);
      expect(hasOngoingLichessGame()).toBe(true);
    }
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS.at(-1)!); // the last delay repeats
    expect(asked()).toBe(DEFAULT_RECONNECT_BACKOFF_MS.length + 1);
    expect(elapsed).toBeGreaterThan(0);
    answer = 'playing';
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS.at(-1)!);
    expect(t.stream.opens).toHaveLength(2);
    t.bridge.dispose();
  });

  test('/api/account/playing says the game is over: one last read of the final state ends it and lifts the lock', async () => {
    const t = await setup(() => notPlaying);
    t.stream.last.onLine(gameFull('e2e4'));
    t.stream.last.fail();
    await flush();
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS[0]!);
    expect(t.session.confirmedEnded).toBe(true);
    expect(t.stream.opens).toHaveLength(2);
    expect(t.session.ongoing).toBe(true); // still locked until the final state arrives
    t.stream.last.onLine(gameFull('e2e4 e7e5 d1h5', 'mate', 'white'));
    await flush();
    expect(t.ended).toHaveLength(1);
    expect(t.ended[0]).toMatchObject({ status: 'mate', winner: 'white' });
    expect(t.session.ongoing).toBe(false);
    expect(hasOngoingLichessGame()).toBe(false);
    expect(() => assertNoAnalysisForLiveHumanGames(t.session)).not.toThrow();
  });

  test('confirmed over but the final read fails too: ends with the last known state (unknownFinish when none)', async () => {
    const t = await setup(() => notPlaying);
    t.stream.last.fail();
    await flush();
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS[0]!);
    t.stream.last.fail('lichess stream ended: http (HTTP 404)');
    await flush();
    expect(t.ended[0]).toMatchObject({ status: 'unknownFinish' });
    expect(hasOngoingLichessGame()).toBe(false);
  });

  test('a clean stream close without a terminal state is treated as a drop, not as the end', async () => {
    const t = await setup(() => playingNow);
    t.stream.last.onLine(gameFull());
    t.stream.last.close();
    await flush();
    expect(t.session.ongoing).toBe(true);
    expect(t.session.connection).toBe('RECONNECTING');
    t.bridge.dispose();
  });

  test('moves are refused while reconnecting (persist-then-send must not run against a stale game)', async () => {
    const t = await setup(() => playingNow);
    t.stream.last.onLine(gameFull());
    t.stream.last.fail();
    await flush();
    let persisted = false;
    await expect(t.bridge.sendMove(t.session, 'e2e4', async () => { persisted = true; })).rejects.toThrow(/Reconnecting/);
    expect(persisted).toBe(false);
    t.bridge.dispose();
  });

  test('dispose closes every stream, cancels the timers and releases the registry', async () => {
    const t = await setup(() => playingNow);
    t.stream.last.onLine(gameFull());
    t.bridge.dispose();
    expect(t.stream.last.closed).toBe(true);
    expect(hasOngoingLichessGame()).toBe(false);
    const t2 = await setup(() => playingNow);
    t2.stream.last.fail();
    await flush();
    t2.bridge.dispose();
    await t2.clock.advance(120_000);
    expect(t2.stream.opens).toHaveLength(1); // the pending reconnect never fired
    expect(t2.http.calls.some((c) => c.url.endsWith('/api/account/playing'))).toBe(false);
  });

  test('the playing check carries the token only in a header and never in the URL', async () => {
    const t = await setup(() => notPlaying);
    t.stream.last.fail();
    await flush();
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS[0]!);
    const call = t.http.calls.find((c) => c.url.endsWith('/api/account/playing'))!;
    expect(call.url).toBe('https://lichess.org/api/account/playing');
    expect(call.headers!.Authorization).toBe('Bearer tok');
    t.bridge.dispose();
  });

  test('M-3 audit: a gameFull against a non-bot keeps the lock until /api/account/playing confirms the game is gone', async () => {
    let answer: 'playing' | 'down' | 'gone' = 'playing';
    const t = await setup(() => (answer === 'playing' ? playingNow : answer === 'down' ? json(503, {}) : notPlaying));
    t.stream.last.onLine(JSON.stringify({
      type: 'gameFull', id: 'game0001', white: { id: 'ahil', name: 'Ahil' }, black: { id: 'someone', name: 'Someone' },
      state: { type: 'gameState', moves: '', wtime: 600000, btime: 600000, status: 'started' },
    }));
    await flush();
    expect(t.errors[0]).toMatch(/not a Lichess BOT/);
    expect(t.session.ongoing).toBe(true);
    expect(hasOngoingLichessGame()).toBe(true);
    expect(() => assertNoAnalysisForLiveHumanGames(t.session)).toThrow(LiveGameAnalysisBlockedError);
    expect(t.ended).toEqual([]);
    expect(t.http.calls.some((c) => c.url === 'https://lichess.org/api/board/game/game0001/abort')).toBe(true);
    // still playing: the lock stays and the abort is retried
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS[0]!);
    expect(t.session.ongoing).toBe(true);
    // cannot tell: the lock stays
    answer = 'down';
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS[1]!);
    expect(t.session.ongoing).toBe(true);
    expect(t.stream.opens).toHaveLength(1); // the foreign game is never re-read
    // confirmed gone: the lock lifts
    answer = 'gone';
    await t.clock.advance(DEFAULT_RECONNECT_BACKOFF_MS[2]!);
    expect(t.session.ongoing).toBe(false);
    expect(hasOngoingLichessGame()).toBe(false);
    expect(t.ended).toHaveLength(1);
    t.bridge.dispose();
  });
});
