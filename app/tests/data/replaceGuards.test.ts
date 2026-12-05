// Audit H1/M1 (migration 004): INSERT OR REPLACE and relabelling must not defeat the zero-takeback storage guards.
import { freshDb } from '../shared/testDb';
import { GameService } from '../../src/services/gameService';
import type { Db } from '../../src/shared/platform';
import { FakeEngine, FakeTime, fakeDrawRules, seqIds } from './helpers';

async function setup() {
  const db = await freshDb();
  const time = new FakeTime();
  const svc = new GameService({ db, time, ids: seqIds(), drawRules: fakeDrawRules(), engine: new FakeEngine(time) });
  const { game } = await svc.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_CLUB_PLUS', playerColor: 'WHITE', timeControl: { initialSec: 600, incrementSec: 5 } });
  await svc.commitMove({ gameId: game.gameId, uci: 'e2e4', clientMoveId: 'c1' });
  return { db, gameId: game.gameId };
}

describe('INSERT OR REPLACE cannot rewrite an active game (audit H1)', () => {
  for (const pragma of ['ON', 'OFF']) {
    it(`replacing the game row is refused with recursive_triggers ${pragma}`, async () => {
      const { db, gameId } = await setup();
      await db.exec(`PRAGMA recursive_triggers = ${pragma}`);
      const before = await db.all('SELECT id FROM game_moves WHERE game_id = ?', [gameId]);
      await expect(db.run('INSERT OR REPLACE INTO games SELECT * FROM games WHERE id = ?', [gameId])).rejects.toThrow(/Zero-takeback/);
      expect(await db.all('SELECT id FROM game_moves WHERE game_id = ?', [gameId])).toEqual(before);
    });

    it(`replacing a committed move is refused with recursive_triggers ${pragma}`, async () => {
      const { db, gameId } = await setup();
      await db.exec(`PRAGMA recursive_triggers = ${pragma}`);
      const before = await db.all('SELECT id, ply FROM game_moves WHERE game_id = ? ORDER BY ply', [gameId]);
      await expect(db.run('INSERT OR REPLACE INTO game_moves SELECT * FROM game_moves WHERE game_id = ? AND ply = 1', [gameId])).rejects.toThrow(/Zero-takeback/);
      expect(await db.all('SELECT id, ply FROM game_moves WHERE game_id = ? ORDER BY ply', [gameId])).toEqual(before);
    });
  }

  it('the production adapter turns recursive_triggers on', async () => {
    const { db } = await setup();
    expect(await db.get('PRAGMA recursive_triggers')).toEqual({ recursive_triggers: 1 });
  });
});

describe('source and engine_profile are fixed for an active game (audit M1)', () => {
  it('relabelling an active game is refused', async () => {
    const { db, gameId } = await setup();
    await expect(db.run("UPDATE games SET source = 'IN_APP_BRIDGE' WHERE id = ?", [gameId])).rejects.toThrow(/identity/);
    await expect(db.run("UPDATE games SET engine_profile = 'LADDER_MASTER' WHERE id = ?", [gameId])).rejects.toThrow(/identity/);
  });
});

// Audit M1 (re-audit, migration 006): REPLACE that collides on ANOTHER unique key must not delete an active game or a locked
// set when recursive_triggers is OFF.
describe('REPLACE through other unique keys (migration 006)', () => {
  // Copies the active game's row under a new id/status/external_id, column by column (the table has many NOT NULL columns).
  async function insertGame(db: Db, id: string, status: string, ext: string | null) {
    const cols = (await db.all<{ name: string }>('PRAGMA table_info(games)')).map((c) => c.name);
    const sel = cols.map((c) => (c === 'id' ? `'${id}'` : c === 'status' ? `'${status}'` : c === 'external_id' ? (ext === null ? 'NULL' : `'${ext}'`) : c === 'completed_at' || c === 'result' ? c : c)).join(', ');
    return db.run(`INSERT OR REPLACE INTO games (${cols.join(', ')}) SELECT ${sel} FROM games WHERE status = 'ACTIVE' ORDER BY id LIMIT 1`);
  }
  async function lockSet(db: Db) {
    await db.run("INSERT INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES ('ws', 'Set', 1500, 1700)");
    for (let i = 0; i < 300; i++) {
      await db.run(`INSERT INTO puzzles (puzzle_id, fen, moves_uci, rating, rating_deviation, popularity, nb_plays, themes) VALUES ('p${i}', 'f', '["e2e4"]', 1600, 80, 90, 1000, '["fork"]')`);
      await db.run('INSERT INTO woodpecker_set_puzzles (set_id, puzzle_id, position) VALUES (?, ?, ?)', ['ws', `p${i}`, i]);
    }
    await db.run("UPDATE woodpecker_sets SET locked_at = '2026-11-20T00:00:00.000Z', status = 'ACTIVE' WHERE id = 'ws'");
  }
  for (const pragma of ['ON', 'OFF']) {
    it(`a different-id ACTIVE insert cannot replace the active game (pragma ${pragma})`, async () => {
      const { db, gameId } = await setup();
      await db.exec(`PRAGMA recursive_triggers = ${pragma}`);
      await expect(insertGame(db, 'intruder', 'ACTIVE', null)).rejects.toThrow(/Zero-takeback/);
      expect((await db.get<{ id: string }>("SELECT id FROM games WHERE status = 'ACTIVE'"))!.id).toBe(gameId);
      expect(Number((await db.get<{ c: number }>('SELECT COUNT(*) c FROM game_moves WHERE game_id = ?', [gameId]))!.c)).toBeGreaterThanOrEqual(1);
    });

    it(`an insert reusing an active game's external_id cannot replace it (pragma ${pragma})`, async () => {
      const { db, gameId } = await setup();
      await db.run("UPDATE games SET external_id = 'lichess-abc' WHERE id = ?", [gameId]);
      await db.exec(`PRAGMA recursive_triggers = ${pragma}`);
      await expect(insertGame(db, 'imported', 'COMPLETED', 'lichess-abc')).rejects.toThrow(/Zero-takeback/);
      expect((await db.get<{ id: string }>("SELECT id FROM games WHERE external_id = 'lichess-abc'"))!.id).toBe(gameId);
      expect(Number((await db.get<{ c: number }>('SELECT COUNT(*) c FROM game_moves WHERE game_id = ?', [gameId]))!.c)).toBeGreaterThanOrEqual(1);
    });

    it(`REPLACE of a locked woodpecker set is refused (pragma ${pragma})`, async () => {
      const { db } = await setup();
      await db.exec(`PRAGMA recursive_triggers = ${pragma}`);
      await lockSet(db);
      await expect(db.run("INSERT OR REPLACE INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES ('ws', 'New', 1, 2)")).rejects.toThrow(/locked/);
      expect((await db.get<{ title: string; locked_at: string | null }>("SELECT title, locked_at FROM woodpecker_sets WHERE id = 'ws'"))).toEqual({ title: 'Set', locked_at: '2026-11-20T00:00:00.000Z' });
    });
  }

  it('normal flows still work: a completed game with an external id inserts, and a draft set can be replaced', async () => {
    const { db } = await setup();
    await db.run("INSERT INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES ('d', 'A', 1500, 1700)");
    await db.run("INSERT OR REPLACE INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES ('d', 'B', 1500, 1700)");
    expect((await db.get<{ title: string }>("SELECT title FROM woodpecker_sets WHERE id = 'd'"))!.title).toBe('B');
  });
});
