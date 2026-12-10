// Completion features over the REAL services adapter (sql.js + Node Stockfish + mock Lichess HTTP):
// multi-move puzzles (FR-TAC-04, §3.7), calibration line grading, scouting by username (FR-OPEN-09), Line-Test book play
// (FR-OPEN-06), Syzygy Torture feedback (FR-END-02), bot sparring with the analysis lock (FR-LICH-09) and study sync
// (FR-LICH-08 / FR-OPEN-11).
import { createNodeEngine } from '../../src/engine/nodeEngine';
import { EngineBridge } from '../../src/engine/engineBridge';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { createRealServices, type RealServicesDeps } from '../../src/integration/realServices';
import type { DeviceBudgets, UciEngine } from '../../src/shared/types';
import type { Db, HttpRequest, NdjsonStreamClient } from '../../src/shared/platform';
import { freshDb } from '../shared/testDb';
import { FakeTime, MemorySecretStore, seqIds } from '../data/helpers';
import { MockHttp, deferred, flush, json } from '../lichess/helpers';
import { insertPuzzle } from '../training/helpers';
import { playUci } from '../../src/domain/drawRules';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const SMALL: DeviceBudgets['perMode'] = { SPARRING: { depth: 4, movetimeMs: 100 }, ANALYSIS: { depth: 6 }, COACH_LIVE: { depth: 6 }, COACHING: { depth: 4, movetimeMs: 100 }, ENDGAME: { depth: 4, movetimeMs: 100 }, LINE_TEST: { depth: 4, movetimeMs: 100 } };

class FakeStream implements NdjsonStreamClient {
  opened: HttpRequest[] = [];
  push: (line: string) => void = () => {};
  private end = deferred<void>();
  open(req: HttpRequest, onLine: (l: string) => void) {
    this.opened.push(req);
    this.push = onLine;
    return { close: () => this.end.resolve(), done: this.end.promise };
  }
}

async function make(eng: UciEngine, opts: { online?: boolean; http?: MockHttp; stream?: NdjsonStreamClient; signedIn?: string[] } = {}) {
  const db = await freshDb();
  await db.run('INSERT INTO player_profile (id, display_name, device_budgets) VALUES (1, ?, ?)',
    ['Me', JSON.stringify({ perMode: SMALL, threads: 1, hashMb: 16, lc0Enabled: false, measuredAt: '2026-11-21T00:00:00Z' })]);
  const secrets = new MemorySecretStore();
  if (opts.signedIn) {
    await secrets.set('lichess_token', 'tok');
    await db.run("INSERT INTO lichess_link (id, lichess_username, scopes, last_game_sync_ms, linked_at) VALUES (1, 'Ahil', ?, 0, '2026-11-21T00:00:00Z')", [JSON.stringify(opts.signedIn)]);
  }
  let online = opts.online ?? true;
  const http = opts.http ?? new MockHttp();
  const time = new FakeTime();
  const deps: RealServicesDeps = {
    db, engine: new EngineBridge({ wasm: async () => eng }), secrets, time, ids: seqIds(`c${Math.random().toString(36).slice(2, 6)}`),
    http, connectivity: { isOnline: async () => online }, openBytes: (b) => openSqlJsDb(b),
    timers: { setInterval: () => 1, clearInterval: () => undefined }, analyseOnStart: false, seedDefaultSets: false,
    ...(opts.stream ? { stream: opts.stream } : {}),
  };
  const H = await createRealServices(deps);
  return { db, H, s: H.services, http, time, setOnline: (v: boolean) => { online = v; } };
}

// 1...Rc8?? 2.Rd8+ Rxd8 3.Rxd8# — two player moves, one forced reply.
const PZ_FEN = '6k1/2r2ppp/8/8/8/8/3R1PPP/3R2K1 b - - 0 1';
const PZ_MOVES = ['c7c8', 'd2d8', 'c8d8', 'd1d8'];

describe('completion features (real services)', () => {
  let eng: UciEngine;
  beforeAll(async () => { eng = await createNodeEngine(); }, 60000);
  afterAll(async () => { await eng.quit(); });

  it('puzzles: replies auto-played, the whole line graded; blind needs the full line; calibration grades lines', async () => {
    const { db, H, s } = await make(eng);
    await insertPuzzle(db, { id: 'mm1', rating: 1500, fen: PZ_FEN, moves: PZ_MOVES, themes: ['backRankMate'] });
    const p = (await s.training.tactics.nextPuzzle('LADDER'))!;
    expect(p).toMatchObject({ id: 'mm1', moves: 2, playerColor: 'WHITE', blind: false });
    expect(await s.training.tactics.reply('mm1', ['d2d8'])).toEqual({ replyUci: 'c8d8', done: false });
    expect(await s.training.tactics.reply('mm1', ['d2d8', 'c8d8', 'd1d8'])).toEqual({ replyUci: null, done: true });
    expect(await s.training.tactics.submit('mm1', ['d2d8', 'c8d8', 'd1d8'], 9000)).toMatchObject({ correct: true, solutionSan: ['Rd8+', 'Rxd8', 'Rxd8#'] });
    // First move right is not enough any more: the line stops early and is graded wrong.
    expect(await s.training.tactics.reply('mm1', ['d2d7'])).toEqual({ replyUci: null, done: true });
    expect((await s.training.tactics.submit('mm1', ['d2d7'], 1000)).correct).toBe(false);

    // Blind submission (rating ≥ 2200): no early stop, engine replies off the solution, partial lines refused.
    await insertPuzzle(db, { id: 'bl1', rating: 2300, fen: PZ_FEN, moves: PZ_MOVES });
    const off = await s.training.tactics.reply('bl1', ['d2d7']);
    expect(off.done).toBe(false);
    expect(off.replyUci).toMatch(/^[a-h][1-8][a-h][1-8]/);
    expect(await s.training.tactics.reply('bl1', ['d2d8'])).toEqual({ replyUci: 'c8d8', done: false });
    await expect(s.training.tactics.submit('bl1', ['d2d8'], 1000)).rejects.toThrow(/full line/i);
    expect((await s.training.tactics.submit('bl1', ['d2d8', 'c8d8', 'd1d8'], 1000)).correct).toBe(true);

    // Calibration: the full line counts; a lone first move on a 2-move puzzle does not.
    await insertPuzzle(db, { id: 'cal1', rating: 1500, fen: PZ_FEN, moves: PZ_MOVES });
    await insertPuzzle(db, { id: 'cal2', rating: 1500, fen: PZ_FEN, moves: PZ_MOVES });
    await s.training.calibration.start('INITIAL');
    await s.training.calibration.submitPuzzleTest([{ puzzleId: 'cal1', uciLine: ['d2d8', 'c8d8', 'd1d8'], timeMs: 1 }, { puzzleId: 'cal2', uci: 'd2d8', timeMs: 1 }]);
    const rows = await db.all<{ puzzle_id: string; is_correct: number }>("SELECT puzzle_id, is_correct FROM puzzle_attempts WHERE mode = 'CALIBRATION' ORDER BY puzzle_id");
    expect(rows).toEqual([{ puzzle_id: 'cal1', is_correct: 1 }, { puzzle_id: 'cal2', is_correct: 0 }]);
    H.dispose();
  }, 60000);

  it('scouting by Lichess username uses the games export via the queue; offline gives a clear message, PGN still works', async () => {
    const pgn = (w: string, b: string, r: string) => `[Event "Rated"]\n[White "${w}"]\n[Black "${b}"]\n[Result "${r}"]\n[ECO "B12"]\n\n1. e4 c6 2. d4 d5 3. e5 Bf5 ${r}\n`;
    const http = new MockHttp().on('https://lichess.org/api/games/user/rival', (req) => {
      expect(req.headers?.Accept).toBe('application/x-chess-pgn');
      return { status: 200, headers: {}, body: [pgn('Me', 'rival', '1-0'), pgn('Other', 'rival', '0-1'), pgn('X', 'rival', '1/2-1/2')].join('\n') };
    });
    const { H, s, setOnline } = await make(eng, { http });
    const d = await s.training.scouting.buildDossier({ opponentName: 'Rival', lichessUsername: 'rival' });
    expect(d.summary[0]).toBe('3 games analysed.');
    expect(http.calls.some((c) => c.url.startsWith('https://lichess.org/api/games/user/rival?') && c.url.includes('max=60') && !c.url.includes('ongoing=true'))).toBe(true);
    setOnline(false);
    await expect(s.training.scouting.buildDossier({ opponentName: 'Rival', lichessUsername: 'rival' })).rejects.toThrow(/needs internet.*paste/i);
    const offline = await s.training.scouting.buildDossier({ opponentName: 'rival', lichessUsername: 'rival', pgnText: pgn('Me', 'rival', '1-0') });
    expect(offline.summary[0]).toBe('1 games analysed.');
    H.dispose();
  }, 60000);

  it('Line-Test: the engine follows the chosen repertoire line; the debrief reports the first deviation', async () => {
    const { H, s } = await make(eng);
    const rep = await H.core.training.repertoire.create({ name: 'Italian', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'CLASSICAL_PRIMARY' });
    await s.training.repertoire.importPgn(rep, '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 *');
    const [line] = await s.training.openings.lineTestOptions();
    expect(line!.name).toBe('Italian: 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.c3');
    const g = await s.gameService.createGame({ mode: 'LINE_TEST', engineProfile: 'LADDER_CLUB_PLUS', playerColor: 'WHITE', timeControl: { initialSec: 180, incrementSec: 2 }, startingFen: line!.startingFen, lineTestId: line!.lineId });
    let r = await s.gameService.commitMove({ gameId: g.id, uci: 'e2e4', clientMoveId: 'a', clientTimeSpentMs: 0 });
    expect(r.game.moves.map((m) => m.uci)).toEqual(['e2e4', 'e7e5']);
    r = await s.gameService.commitMove({ gameId: g.id, uci: 'g1f3', clientMoveId: 'b', clientTimeSpentMs: 0 });
    expect(r.game.moves[3]!.uci).toBe('b8c6');
    r = await s.gameService.commitMove({ gameId: g.id, uci: 'f1b5', clientMoveId: 'c', clientTimeSpentMs: 0 }); // deviation
    expect(r.coaching).toBeUndefined(); // tournament mode: no feedback during the game
    await s.gameService.resign(g.id);
    await H.idle();
    const deb = (await s.training.openings.debriefs()).find((x) => x.gameId === g.id)!;
    expect(deb).toMatchObject({ exitPly: 5, deviatedBy: 'PLAYER', playedSan: 'Bb5', bookSan: 'Bc4', lineTest: { lineId: line!.lineId, completedLine: false } });

    // Black line: the engine (White) opens with the book move as soon as the game is created.
    const bl = await H.core.training.repertoire.create({ name: 'Sicilian', color: 'BLACK', coverage: 'BLACK_VS_E4', arsenalType: 'SHARP_MUST_WIN' });
    await s.training.repertoire.importPgn(bl, '1. e4 c5 2. Nf3 d6 *');
    const bline = (await s.training.openings.lineTestOptions()).find((o) => o.playerColor === 'BLACK')!;
    const g2 = await s.gameService.createGame({ mode: 'LINE_TEST', engineProfile: 'LADDER_CLUB_PLUS', playerColor: 'BLACK', timeControl: { initialSec: 180, incrementSec: 2 }, startingFen: bline.startingFen, lineTestId: bline.lineId });
    expect(g2.moves.map((m) => m.uci)).toEqual(['e2e4']);
    const r2 = await s.gameService.commitMove({ gameId: g2.id, uci: 'c7c5', clientMoveId: 'd', clientTimeSpentMs: 0 });
    expect(r2.game.moves.map((m) => m.uci)).toEqual(['e2e4', 'c7c5', 'g1f3']);
    await s.gameService.resign(g2.id);
    await H.idle();
    H.dispose();
  }, 90000);

  it('Syzygy Torture: exact feedback in ENDGAME practice (live), pre-verified only offline; refused for tournament games', async () => {
    const KQK = '8/8/8/4k3/8/8/8/4K2Q w - - 0 1';
    const AFTER = '8/8/2Q5/4k3/8/8/8/4K3 b - - 1 1';
    const tbBody: Record<string, unknown> = {
      '8/8/8/4k3/8/8/8/4K2Q w - -': { category: 'win', dtz: 19, moves: [{ uci: 'h1c6', category: 'loss', dtz: -18 }] },
      '8/8/2Q5/4k3/8/8/8/4K3 b - -': { category: 'loss', dtz: -18, moves: [] },
    };
    const http = new MockHttp().on('https://tablebase.lichess.ovh/standard', (req) => {
      const fen = decodeURIComponent(new URL(req.url).searchParams.get('fen') ?? '').split(' ').slice(0, 4).join(' ');
      return tbBody[fen] ? json(200, tbBody[fen]) : json(404, {});
    });
    const { db, H, s, setOnline } = await make(eng, { http });
    const torture = await s.training.endgames.torture();
    expect(torture.online).toBe(true);
    expect(torture.positions.every((p) => p.available)).toBe(true);
    const g = await s.gameService.createGame({ mode: 'ENDGAME', engineProfile: 'LADDER_SPARRING_HUMANLIKE', playerColor: 'WHITE', timeControl: { initialSec: 600, incrementSec: 5 }, startingFen: KQK });
    await s.gameService.commitMove({ gameId: g.id, uci: 'h1c6', clientMoveId: 't1', clientTimeSpentMs: 0 });
    const f = await s.training.endgames.tortureFeedback(g.id);
    expect(f).toMatchObject({ available: true, source: 'LIVE', resultKept: true });
    // The two probed positions are now stored, so they also work offline (and the lesson becomes tablebase-verified).
    setOnline(false);
    expect((await s.training.endgames.tortureFeedback(g.id)).source).toBe('PRE_VERIFIED');
    expect((await s.training.endgames.curriculum()).find((p) => p.fen === KQK)!.verification).toBe('TABLEBASE');
    const off = await s.training.endgames.torture();
    // The shipped bundle now carries real Syzygy rows for the whole curriculum, so more than KQK is playable offline;
    // what matters here is that the position probed in this test is now pre-verified.
    expect(off.positions.filter((p) => p.available).map((p) => p.fen)).toContain(KQK);
    void AFTER;
    await s.gameService.resign(g.id);
    await H.idle();
    expect(JSON.parse((await db.get<{ resistance_metrics: string }>('SELECT resistance_metrics FROM games WHERE id = ?', [g.id]))!.resistance_metrics)).toMatchObject({ kind: 'ENDGAME_SPARRING', goal: 'WIN', outcome: 'LOSS', converted: false });
    const sp = await s.gameService.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_SPARRING_HUMANLIKE', playerColor: 'WHITE', timeControl: { initialSec: 600, incrementSec: 5 }, startingFen: KQK });
    await expect(s.training.endgames.tortureFeedback(sp.id)).rejects.toThrow(/locked|only given in endgame practice/);
    await s.gameService.resign(sp.id);
    H.dispose();
  }, 90000);

  it('bot sparring: BOT-only challenge, moves persisted before sending, all analysis locked until the end, game imported', async () => {
    const stream = new FakeStream();
    let dbRef: Db | null = null;
    const persistedAtSend: number[] = [];
    const http = new MockHttp()
      .on('https://lichess.org/api/user/maia1', json(200, { id: 'maia1', username: 'maia1', title: 'BOT' }))
      .on('https://lichess.org/api/user/friend', json(200, { id: 'friend', username: 'Friend' }))
      .on('https://lichess.org/api/challenge/maia1', json(200, { id: 'bot00001', status: 'created' }))
      .on('https://lichess.org/api/account/playing', json(200, { nowPlaying: [] })) // invariant 5: no game running once the bot game is over
      .on('https://lichess.org/api/board/game/bot00001/move/', async () => {
        persistedAtSend.push(Number((await dbRef!.get<{ c: number }>("SELECT COUNT(*) AS c FROM audit_log WHERE event = 'LICHESS_BOT_MOVE'"))!.c));
        return json(200, { ok: true });
      })
      .on('https://lichess.org/api/board/', json(200, { ok: true }));
    const { db, H, s } = await make(eng, { http, stream, signedIn: ['study:read', 'study:write', 'board:play', 'challenge:write'] });
    dbRef = db;
    expect((await s.lichess.bot.availability()).reason).toMatch(/Settings/);
    await s.settings.update({ botSparring: true });
    expect(await s.lichess.bot.availability()).toEqual({ available: true, reason: null });
    await expect(s.lichess.bot.challenge({ botUsername: 'friend', initialSec: 600, incrementSec: 0 })).rejects.toThrow(/not a Lichess BOT/);

    const v0 = await s.lichess.bot.challenge({ botUsername: 'maia1', initialSec: 600, incrementSec: 0, color: 'WHITE' });
    expect(v0).toMatchObject({ lichessGameId: 'bot00001', botName: 'maia1', ongoing: true });
    stream.push(JSON.stringify({ type: 'gameFull', id: 'bot00001', white: { id: 'ahil', name: 'Ahil' }, black: { id: 'maia1', name: 'maia1', title: 'BOT' },
      state: { type: 'gameState', moves: '', wtime: 600000, btime: 600000, status: 'started' } }));
    await flush();
    expect((await s.lichess.bot.current())!.playerColor).toBe('WHITE');
    // Analysis lock (FR-LICH-09) on every entry point, and no in-app game can start.
    await expect(s.gameService.analysePosition('8/8/8/4k3/8/8/8/4K2Q w - - 0 1')).rejects.toThrow(/locked/i);
    expect('probe' in s.training.endgames).toBe(false); // L3: no free-FEN tablebase oracle
    await expect(s.gameService.getReview('any')).rejects.toThrow(/locked/i);
    await expect(s.training.openings.noveltyScan('C50')).rejects.toThrow(/locked/i);
    await expect(s.gameService.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_SPARRING_HUMANLIKE', playerColor: 'WHITE', timeControl: { initialSec: 600, incrementSec: 0 } })).rejects.toThrow(/bot game/);

    const seen: string[] = [];
    const unsub = s.lichess.bot.subscribe((v) => seen.push(v.moves.map((m) => m.uci).join(' ')));
    await expect(s.lichess.bot.move('e2e5')).rejects.toThrow(/illegal/i);
    const v1 = await s.lichess.bot.move('e2e4');
    expect(v1.moves.map((m) => m.san)).toEqual(['e4']);
    expect(persistedAtSend).toEqual([1]); // committed to SQLite before the move was sent (Invariant 2)
    stream.push(JSON.stringify({ type: 'gameState', moves: 'e2e4 e7e5', wtime: 598000, btime: 599000, status: 'started' }));
    await flush();
    expect(seen.at(-1)).toBe('e2e4 e7e5');
    await expect(s.lichess.bot.move('e7e5')).rejects.toThrow();
    stream.push(JSON.stringify({ type: 'gameState', moves: 'e2e4 e7e5', wtime: 598000, btime: 599000, status: 'resign', winner: 'white' }));
    await flush(); await flush();
    unsub();
    const end = (await s.lichess.bot.current())!;
    expect(end).toMatchObject({ ongoing: false, result: '1-0' });
    const imported = await db.get<{ source: string; engine_profile: string; result: string }>("SELECT source, engine_profile, result FROM games WHERE external_id = 'bot00001'");
    expect(imported).toEqual({ source: 'LICHESS_BOT_BRIDGE', engine_profile: 'LICHESS_BOT', result: '1-0' });
    expect(Number((await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM audit_log WHERE event = 'LICHESS_BOT_MOVE'"))!.c)).toBe(2);
    // Lock released after the game: positions of the finished game can be analysed, a free FEN still cannot (M-2).
    const afterE4 = playUci(START_FEN, 'e2e4');
    expect((await s.gameService.analysePosition(afterE4)).length).toBeGreaterThan(0);
    await expect(s.gameService.analysePosition('8/8/8/4k3/8/8/8/4K2Q w - - 0 1')).rejects.toThrow(/own finished games/i);
    await H.idle();
    H.dispose();
  }, 90000);

  it('bot sparring is reported unavailable without a streaming client', async () => {
    const { H, s } = await make(eng, { signedIn: ['board:play', 'challenge:write'] });
    expect((await s.lichess.bot.availability()).reason).toMatch(/streaming/);
    await expect(s.lichess.bot.challenge({ botUsername: 'maia1', initialSec: 60, incrementSec: 0 })).rejects.toThrow(/streaming/);
    H.dispose();
  }, 30000);

  it('study sync: status, push (conflicts never silent), pull merges remote lines', async () => {
    let remote = '';
    const http = new MockHttp()
      .on((r) => r.method === 'GET' && r.url.startsWith('https://lichess.org/api/study/st1.pgn'), () => ({ status: 200, headers: {}, body: remote }))
      .on((r) => r.method === 'POST' && r.url === 'https://lichess.org/api/study/st1/import-pgn', (req) => {
        remote = decodeURIComponent(new URLSearchParams(req.body ?? '').get('pgn') ?? '');
        return json(200, { chapters: [{ id: 'ch1', name: 'Italian' }] });
      });
    const { H, s, setOnline } = await make(eng, { http, signedIn: ['study:read', 'study:write'] });
    const rep = await H.core.training.repertoire.create({ name: 'Italian', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'CLASSICAL_PRIMARY' });
    await s.training.repertoire.importPgn(rep, '1. e4 e5 2. Nf3 Nc6 3. Bc4 *');
    expect((await s.lichess.studies.status(rep, 'st1')).state).toBe('LOCAL_AHEAD');
    expect((await s.lichess.studies.push(rep, 'st1')).state).toBe('IN_SYNC');
    // Someone edits the study on Lichess → REMOTE_AHEAD; a plain push is refused, pull merges.
    remote = '[Event "Italian"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *\n';
    const st = await s.lichess.studies.push(rep, 'st1');
    expect(st).toMatchObject({ state: 'REMOTE_AHEAD', canPull: true });
    const pulled = await s.lichess.studies.pull(rep, 'st1');
    expect(pulled.state).toBe('IN_SYNC');
    expect((await s.training.openings.lineTestOptions())[0]!.name).toContain('3.Bc4 Bc5');
    setOnline(false);
    await expect(s.lichess.studies.status(rep, 'st1')).rejects.toThrow(/need internet/);
    H.dispose();
  }, 60000);
});
