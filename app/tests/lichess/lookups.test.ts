import { LichessQueue } from '../../src/lichess/queue';
import { LichessExplorer, explorerCacheKey } from '../../src/lichess/explorer';
import { LichessCloudEval, cloudEvalToLines } from '../../src/lichess/cloudEval';
import { LichessTablebase, tablebaseEligible } from '../../src/lichess/tablebase';
import type { HttpResponse } from '../../src/shared/platform';
import { freshDb } from '../shared/testDb';
import { FakeClock, MockHttp, deferred, flush, json } from './helpers';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const KQK = '8/8/8/4k3/8/8/8/4K2Q w - - 0 1';

async function setup() {
  const clock = new FakeClock();
  const db = await freshDb();
  const http = new MockHttp();
  const queue = new LichessQueue({ http, time: clock, scheduler: clock });
  return { clock, db, http, queue };
}

describe('Explorer (FR-LICH-04, FR-OPEN-05, D-11)', () => {
  const body = { white: 10, draws: 5, black: 3, moves: [{ uci: 'e2e4', san: 'e4', white: 6, draws: 2, black: 1 }] };

  test('no token → no request; returns null without cache', async () => {
    const { db, http, queue, clock } = await setup();
    http.on('https://explorer.lichess.org/', json(200, body));
    const ex = new LichessExplorer({ queue, db, time: clock, getToken: async () => null });
    expect(await ex.lookup('masters', START)).toBeNull();
    expect(http.calls).toHaveLength(0);
  });

  test('sends bearer token to explorer.lichess.org and caches with 24 h (masters) / 6 h (lichess) TTL', async () => {
    const { db, http, queue, clock } = await setup();
    http.on('https://explorer.lichess.org/', json(200, body));
    const ex = new LichessExplorer({ queue, db, time: clock, getToken: async () => 'tok' });
    const r1 = await ex.lookup('masters', START);
    expect(r1).toMatchObject({ white: 10, draws: 5, black: 3, fromCache: false });
    expect(r1!.moves[0]).toEqual({ uci: 'e2e4', san: 'e4', white: 6, draws: 2, black: 1 });
    const call = http.calls[0]!;
    expect(call.url.startsWith('https://explorer.lichess.org/masters?')).toBe(true);
    expect(new URL(call.url).searchParams.get('fen')).toBe(START);
    expect(call.headers!.Authorization).toBe('Bearer tok');
    const row = await db.get<{ db: string; expires_at: string; fetched_at: string }>('SELECT * FROM explorer_cache');
    expect(Date.parse(row!.expires_at) - Date.parse(row!.fetched_at)).toBe(24 * 3600_000);

    await clock.advance(23 * 3600_000);
    expect((await ex.lookup('masters', START))!.fromCache).toBe(true);
    expect(http.calls).toHaveLength(1);
    await clock.advance(2 * 3600_000);
    expect((await ex.lookup('masters', START))!.fromCache).toBe(false);
    expect(http.calls).toHaveLength(2);

    await ex.lookup('lichess', START, { ratings: [1600, 1800], speeds: ['rapid'] });
    const lrow = await db.get<{ expires_at: string; fetched_at: string }>("SELECT * FROM explorer_cache WHERE db = 'lichess'");
    expect(Date.parse(lrow!.expires_at) - Date.parse(lrow!.fetched_at)).toBe(6 * 3600_000);
    const lurl = new URL(http.calls[2]!.url);
    expect(lurl.searchParams.get('ratings')).toBe('1600,1800');
    expect(lurl.searchParams.get('speeds')).toBe('rapid');
  });

  test('stale cache is served when signed out or the request fails', async () => {
    const { db, http, queue, clock } = await setup();
    http.on('https://explorer.lichess.org/', json(200, body));
    let token: string | null = 'tok';
    const ex = new LichessExplorer({ queue, db, time: clock, getToken: async () => token });
    await ex.lookup('player', START, { player: 'Ahil', color: 'white' });
    await clock.advance(7 * 3600_000);
    token = null;
    expect(await ex.lookup('player', START, { player: 'ahil', color: 'white' })).toMatchObject({ fromCache: true, white: 10 });
    expect(http.calls).toHaveLength(1);
  });

  test('player DB NDJSON stream: last line wins; cache key ignores move counters and option order', async () => {
    const { db, http, queue, clock } = await setup();
    http.on('https://explorer.lichess.org/player', { status: 200, headers: {}, body: '{"white":1,"draws":0,"black":0,"moves":[]}\n{"white":4,"draws":1,"black":2,"moves":[]}\n' });
    const ex = new LichessExplorer({ queue, db, time: clock, getToken: async () => 'tok' });
    expect(await ex.lookup('player', START, { player: 'Ahil', color: 'white' })).toMatchObject({ white: 4, draws: 1, black: 2 });
    expect(explorerCacheKey('lichess', START, { speeds: ['rapid', 'blitz'] }))
      .toBe(explorerCacheKey('lichess', START.replace(' 0 1', ' 5 9'), { speeds: ['blitz', 'rapid'] }));
  });
});

describe('Cloud eval (FR-LICH-03)', () => {
  test('404 → null (engine fallback), and the miss is remembered', async () => {
    const { db, http, queue, clock } = await setup();
    http.on('https://lichess.org/api/cloud-eval', json(404, { error: 'No cloud evaluation available for that position' }));
    const ce = new LichessCloudEval({ queue, db, time: clock });
    expect(await ce.evaluate(START)).toBeNull();
    expect(await ce.evaluate(START)).toBeNull();
    expect(http.calls).toHaveLength(1);
    expect(new URL(http.calls[0]!.url).searchParams.get('multiPv')).toBe('5');
  });

  test('maps pvs to AnalysisResult lines and caches in fen_eval_cache (LICHESS_CLOUD)', async () => {
    const { db, http, queue, clock } = await setup();
    http.on('https://lichess.org/api/cloud-eval', json(200, {
      fen: START, knodes: 1000, depth: 40,
      pvs: [{ moves: 'e2e4 e7e5 g1f3', cp: 25 }, { moves: 'd2d4 d7d5', cp: 18 }, { moves: 'g1f3', mate: 12 }],
    }));
    const ce = new LichessCloudEval({ queue, db, time: clock });
    const r = await ce.evaluate(START);
    expect(r!.lines).toHaveLength(3);
    expect(r!.lines[0]).toEqual({ moves: ['e2e4', 'e7e5', 'g1f3'], cp: 25, mate: null, depth: 40, multipv: 1 });
    expect(r!.lines[2]).toMatchObject({ cp: null, mate: 12, multipv: 3 });
    expect(r!.source).toBe('LICHESS_CLOUD');
    const row = await db.get<{ source: string; depth: number; fen_normalized: string }>('SELECT * FROM fen_eval_cache');
    expect(row).toMatchObject({ source: 'LICHESS_CLOUD', depth: 40, fen_normalized: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -' });
    await ce.evaluate(START.replace(' 0 1', ' 3 7'));
    expect(http.calls).toHaveLength(1);
  });

  test('black-to-move cloud values are converted to side-to-move perspective', () => {
    const lines = cloudEvalToLines({ depth: 20, pvs: [{ moves: 'e7e5', cp: 30 }, { moves: 'd7d5', mate: -3 }] },
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(lines[0]!.cp).toBe(-30);
    expect(lines[1]!.mate).toBe(3);
  });
});

describe('Tablebase (FR-LICH-04, §3.9)', () => {
  const tbBody = {
    category: 'win', dtz: 13, dtm: 15,
    moves: [
      { uci: 'h1h5', san: 'Qh5+', category: 'loss', dtz: -12 },
      { uci: 'h1e4', san: 'Qe4+', category: 'loss', dtz: -14 },
      { uci: 'e1d2', san: 'Kd2', category: 'draw', dtz: 0 },
    ],
  };

  test('eligibility: ≤ 7 pieces and no castling rights', () => {
    expect(tablebaseEligible(KQK)).toBe(true);
    expect(tablebaseEligible(START)).toBe(false);
    expect(tablebaseEligible('r3k3/8/8/8/8/8/8/4K3 b q - 0 1')).toBe(false);
  });

  test('skips >7 pieces or castling rights without any request', async () => {
    const { db, http, queue, clock } = await setup();
    const tb = new LichessTablebase({ queue, db, time: clock, scheduler: clock });
    expect(await tb.probe(START)).toBeNull();
    expect(await tb.probe('4k2r/8/8/8/8/8/8/4K3 b k - 0 1')).toBeNull();
    expect(http.calls).toHaveLength(0);
  });

  test('probes tablebase.lichess.ovh, maps WDL/best moves, caches in tablebase_verified', async () => {
    const { db, http, queue, clock } = await setup();
    http.on('https://tablebase.lichess.ovh/standard', json(200, tbBody));
    const tb = new LichessTablebase({ queue, db, time: clock, scheduler: clock });
    const r = await tb.probe(KQK);
    expect(r).toEqual({ wdl: 2, dtz: 13, bestMoves: ['h1h5', 'h1e4'], category: 'win' });
    expect(new URL(http.calls[0]!.url).searchParams.get('fen')).toBe(KQK);
    expect(await tb.probe(KQK)).toEqual({ wdl: 2, dtz: 13, bestMoves: ['h1h5', 'h1e4'], category: 'win' });
    expect(http.calls).toHaveLength(1);
    expect(await db.get('SELECT wdl, dtz FROM tablebase_verified')).toEqual({ wdl: 2, dtz: 13 });
  });

  test('interactive probe never waits more than 1.5 s, even behind a slow background request', async () => {
    const { db, http, queue, clock } = await setup();
    const slow = deferred<HttpResponse>();
    http.on('https://lichess.org/api/games', () => slow.promise);
    http.on('https://tablebase.lichess.ovh/', json(200, tbBody));
    const bg = queue.send({ method: 'GET', url: 'https://lichess.org/api/games/user/x' });
    const tb = new LichessTablebase({ queue, db, time: clock, scheduler: clock });
    let result: unknown = 'pending';
    const p = tb.probe(KQK, { interactive: true }).then((r) => { result = r; });
    await clock.advance(1499);
    expect(result).toBe('pending');
    await clock.advance(1);
    await p;
    expect(result).toBeNull();
    slow.resolve(json(200, ''));
    await bg;
    await flush();
    expect(http.calls.some((c) => c.url.includes('tablebase'))).toBe(false); // expired request was dropped
  });

  test('interactive probe goes to the queue front and returns in time when the network is quick', async () => {
    const { db, http, queue, clock } = await setup();
    const slow = deferred<HttpResponse>();
    http.on('https://lichess.org/first', () => slow.promise);
    http.on('https://lichess.org/bg', json(200, {}));
    http.on('https://tablebase.lichess.ovh/', json(200, tbBody));
    const first = queue.send({ method: 'GET', url: 'https://lichess.org/first' });
    const bg = queue.send({ method: 'GET', url: 'https://lichess.org/bg' });
    const tb = new LichessTablebase({ queue, db, time: clock, scheduler: clock });
    const p = tb.probe(KQK, { interactive: true });
    await clock.advance(200);
    slow.resolve(json(200, {}));
    expect((await p)?.wdl).toBe(2);
    await Promise.all([first, bg]);
    expect(http.calls.map((c) => new URL(c.url).host + new URL(c.url).pathname))
      .toEqual(['lichess.org/first', 'tablebase.lichess.ovh/standard', 'lichess.org/bg']);
  });
});
