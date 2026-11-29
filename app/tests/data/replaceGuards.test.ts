// Audit H1/M1 (migration 004): INSERT OR REPLACE and relabelling must not defeat the zero-takeback storage guards.
import { freshDb } from '../shared/testDb';
import { GameService } from '../../src/services/gameService';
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
