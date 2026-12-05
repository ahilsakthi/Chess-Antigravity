// FR-RULE-01 / Invariant 2: zero takeback at the storage layer and in the service API.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { freshDb } from '../shared/testDb';
import { GameService, GameServiceError } from '../../src/services/gameService';
import { FakeEngine, FakeTime, fakeDrawRules, seqIds } from './helpers';
import type { Db } from '../../src/shared/platform';

async function setup() {
  const db = await freshDb();
  const time = new FakeTime();
  const engine = new FakeEngine(time);
  const svc = new GameService({ db, time, ids: seqIds(), drawRules: fakeDrawRules(), engine });
  const { game } = await svc.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_CLUB_PLUS', playerColor: 'WHITE', timeControl: { initialSec: 600, incrementSec: 5 } });
  await svc.commitMove({ gameId: game.gameId, uci: 'e2e4', clientMoveId: 'c1' });
  return { db, svc, gameId: game.gameId };
}

const count = async (db: Db, sql: string, p: unknown[] = []) => Number((await db.get<{ c: number }>(sql, p))!.c);

describe('zero-takeback triggers', () => {
  it('rejects deleting moves of an active game', async () => {
    const { db, gameId } = await setup();
    await expect(db.run('DELETE FROM game_moves WHERE game_id = ?', [gameId])).rejects.toThrow(/Zero-takeback/);
    expect(await count(db, 'SELECT COUNT(*) c FROM game_moves WHERE game_id = ?', [gameId])).toBe(2);
  });

  it('rejects rewriting committed moves (uci/san/fen/ply), even after completion', async () => {
    const { db, svc, gameId } = await setup();
    for (const col of ['uci', 'san', 'fen_before', 'fen_after', 'ply']) {
      await expect(db.run(`UPDATE game_moves SET ${col} = ${col === 'ply' ? '99' : "'x'"} WHERE game_id = ?`, [gameId])).rejects.toThrow(/immutable/);
    }
    await svc.resign(gameId);
    await expect(db.run("UPDATE game_moves SET uci = 'a2a3' WHERE game_id = ?", [gameId])).rejects.toThrow(/immutable/);
  });

  it('rejects deleting the active game (no cascade takeback)', async () => {
    const { db, gameId } = await setup();
    await expect(db.run('DELETE FROM games WHERE id = ?', [gameId])).rejects.toThrow(/active game cannot be deleted/);
    expect(await count(db, 'SELECT COUNT(*) c FROM games')).toBe(1);
  });

  it('allows at most one active game (service and DB)', async () => {
    const { db, svc } = await setup();
    await expect(svc.createGame({ mode: 'COACHING', engineProfile: 'LADDER_MASTER', playerColor: 'WHITE', timeControl: { initialSec: 60, incrementSec: 0 } }))
      .rejects.toMatchObject({ code: 'ACTIVE_GAME_EXISTS' });
    await expect(db.run(
      "INSERT INTO games (id, source, player_color, opponent_name, time_control_initial_sec, time_control_increment_sec, starting_fen, current_fen, white_clock_ms, black_clock_ms) VALUES ('g2','IN_APP_SPARRING','WHITE','x',60,0,'f','f',1,1)",
    )).rejects.toThrow(/UNIQUE|another game is already active/); // migration 006 trigger fires before the index
  });

  it('service exposes no takeback-style API and the source passes the CI guard regex', () => {
    const names = Object.getOwnPropertyNames(GameService.prototype);
    for (const n of names) expect(n).not.toMatch(/undo|takeback|deleteMove|setPosition|revert|rollback/i);
    const src = readFileSync(fileURLToPath(new URL('../../src/services/gameService.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/\b(undo|takeback|takeBack|deleteMove|setPosition|revertMove|rollbackMove)\s*\(/);
    expect(GameServiceError).toBeDefined();
  });
});
