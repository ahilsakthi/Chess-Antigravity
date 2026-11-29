import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { LichessQueue } from '../../src/lichess/queue';
import {
  BotBridge, BotBridgeDisabledError, LiveGameAnalysisBlockedError, MissingScopeError, NotABotError,
  assertNoAnalysisForLiveHumanGames, hasOngoingLichessGame, type NdjsonStreamClient,
} from '../../src/lichess/botBridge';
import type { HttpRequest } from '../../src/shared/platform';
import { freshDb } from '../shared/testDb';
import { FakeClock, MockHttp, deferred, flush, json } from './helpers';

class FakeStream implements NdjsonStreamClient {
  opened: HttpRequest[] = [];
  push: (line: string) => void = () => {};
  closed = false;
  private end = deferred<void>();
  open(req: HttpRequest, onLine: (l: string) => void) {
    this.opened.push(req);
    this.push = onLine;
    return { close: () => { this.closed = true; this.end.resolve(); }, done: this.end.promise };
  }
}

const BOT = { id: 'maia1', username: 'maia1', title: 'BOT' };

async function setup(opts: { enabled?: boolean; scopes?: string[] } = {}) {
  const clock = new FakeClock();
  const db = await freshDb();
  await db.run('INSERT INTO lichess_link (id, lichess_username, scopes) VALUES (1, ?, ?)',
    ['Ahil', JSON.stringify(opts.scopes ?? ['study:read', 'study:write', 'board:play', 'challenge:write'])]);
  const http = new MockHttp()
    .on('https://lichess.org/api/user/maia1', json(200, BOT))
    .on('https://lichess.org/api/user/humanfriend', json(200, { id: 'humanfriend', username: 'HumanFriend' }))
    .on('https://lichess.org/api/challenge/', json(200, { id: 'game0001', status: 'created' }))
    .on('https://lichess.org/api/board/', json(200, { ok: true }));
  const queue = new LichessQueue({ http, time: clock, scheduler: clock });
  const stream = new FakeStream();
  const bridge = new BotBridge({ queue, stream, db, getToken: async () => 'tok', enabled: opts.enabled ?? true });
  return { db, http, stream, bridge };
}

const gameFull = (white: object, black: object, moves = '', status = 'started') => JSON.stringify({
  type: 'gameFull', id: 'game0001', white, black, initialFen: 'startpos',
  state: { type: 'gameState', moves, wtime: 600000, btime: 600000, winc: 0, binc: 0, status },
});

describe('Bot sparring bridge (FR-LICH-09, Invariant 5)', () => {
  test('refuses non-BOT targets before any challenge is sent', async () => {
    const { bridge, http } = await setup();
    await expect(bridge.challengeBot('humanfriend', { initialSec: 600, incrementSec: 0 })).rejects.toBeInstanceOf(NotABotError);
    expect(http.calls.some((c) => c.url.includes('/api/challenge/'))).toBe(false);
  });

  test('disabled switch or missing scopes → refused', async () => {
    await expect((await setup({ enabled: false })).bridge.challengeBot('maia1', { initialSec: 600, incrementSec: 0 }))
      .rejects.toBeInstanceOf(BotBridgeDisabledError);
    await expect((await setup({ scopes: ['study:read', 'study:write'] })).bridge.challengeBot('maia1', { initialSec: 600, incrementSec: 0 }))
      .rejects.toBeInstanceOf(MissingScopeError);
  });

  test('mocked challenge starts a game with analysis locked; moves are persisted before sending', async () => {
    const { bridge, http, stream } = await setup();
    const { challengeId } = await bridge.challengeBot('maia1', { initialSec: 600, incrementSec: 5, color: 'white' });
    expect(challengeId).toBe('game0001');
    const ch = http.calls.find((c) => c.url === 'https://lichess.org/api/challenge/maia1')!;
    expect(ch.method).toBe('POST');
    expect(ch.headers!.Authorization).toBe('Bearer tok');
    const form = new URLSearchParams(ch.body);
    expect(form.get('rated')).toBe('false');
    expect(form.get('clock.limit')).toBe('600');
    expect(form.get('clock.increment')).toBe('5');

    const states: string[][] = [];
    const ended: string[] = [];
    const session = await bridge.startGame('game0001', { onState: (s) => states.push(s.moves), onEnd: (s) => ended.push(s.status) });
    expect(stream.opened[0]!.url).toBe('https://lichess.org/api/board/game/stream/game0001');
    expect(session.isLiveHumanGame).toBe(true); // fail closed until gameFull proves a BOT
    expect(() => assertNoAnalysisForLiveHumanGames(session)).toThrow(LiveGameAnalysisBlockedError);

    stream.push('');
    stream.push(gameFull({ id: 'ahil', name: 'Ahil' }, { id: 'maia1', name: 'maia1', title: 'BOT' }));
    expect(session.isLiveHumanGame).toBe(false);
    expect(session.myColor).toBe('white');
    expect(session.analysisLocked).toBe(true);
    expect(hasOngoingLichessGame()).toBe(true);
    expect(() => assertNoAnalysisForLiveHumanGames(session)).toThrow(/bot game in progress/);

    const order: string[] = [];
    const before = http.calls.length;
    await bridge.sendMove(session, 'e2e4', async () => { order.push(`persist@${http.calls.length - before}`); });
    expect(order).toEqual(['persist@0']);
    expect(http.calls.at(-1)!.url).toBe('https://lichess.org/api/board/game/game0001/move/e2e4');

    stream.push(JSON.stringify({ type: 'gameState', moves: 'e2e4 e7e5', wtime: 598000, btime: 599000, status: 'started' }));
    stream.push(JSON.stringify({ type: 'gameState', moves: 'e2e4 e7e5', wtime: 598000, btime: 599000, status: 'resign', winner: 'white' }));
    await flush();
    expect(states).toEqual([[], ['e2e4', 'e7e5'], ['e2e4', 'e7e5']]);
    expect(ended).toEqual(['resign']);
    expect(session.ongoing).toBe(false);
    expect(stream.closed).toBe(true);
    expect(() => assertNoAnalysisForLiveHumanGames(session)).not.toThrow(); // post-game review allowed
    expect(hasOngoingLichessGame()).toBe(false);
  });

  test('a gameFull against a non-BOT opponent is aborted and stays a locked live human game', async () => {
    const { bridge, http, stream } = await setup();
    const errors: Error[] = [];
    const session = await bridge.startGame('game0001', { onError: (e) => errors.push(e) });
    stream.push(gameFull({ id: 'ahil', name: 'Ahil' }, { id: 'humanfriend', name: 'HumanFriend' }));
    await flush();
    expect(session.isLiveHumanGame).toBe(true);
    expect(errors[0]).toBeInstanceOf(NotABotError);
    expect(http.calls.some((c) => c.url === 'https://lichess.org/api/board/game/game0001/abort')).toBe(true);
    await expect(bridge.sendMove(session, 'e2e4', async () => {})).rejects.toThrow();
    expect(http.calls.some((c) => c.url.includes('/move/'))).toBe(false);
    // M-3 audit: the abort request is not proof the game ended, so the lock stays (see botBridge.reconnect.test.ts).
    expect(session.ongoing).toBe(true);
    expect(hasOngoingLichessGame()).toBe(true);
    bridge.dispose();
    expect(hasOngoingLichessGame()).toBe(false);
  });

  test('a registered ongoing live human game blocks all analysis', () => {
    expect(() => assertNoAnalysisForLiveHumanGames({ isLiveHumanGame: true, ongoing: true })).toThrow(/human/);
    expect(() => assertNoAnalysisForLiveHumanGames({ isLiveHumanGame: true, ongoing: false })).not.toThrow();
    expect(() => assertNoAnalysisForLiveHumanGames(null)).not.toThrow();
  });

  test('no source file references the BOT-upgrade or takeback endpoints', () => {
    const forbidden = ['bot/account/' + 'upgrade', '/take' + 'back/'];
    const root = fileURLToPath(new URL('../../src/', import.meta.url));
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx|js|mjs)$/.test(e)) files.push(p); } };
    walk(root);
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const bad of forbidden) expect(src.includes(bad), `${f} contains ${bad}`).toBe(false);
    }
  });
});
