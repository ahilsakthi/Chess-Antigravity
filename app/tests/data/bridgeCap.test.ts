// M-9 / FR-OPEN-10: the Opening-to-Middlegame Bridge ends at 15 moves each with NO result, without weakening zero-takeback.
import { freshDb } from '../shared/testDb';
import { BRIDGE_CAP_PLIES, GameService } from '../../src/services/gameService';
import { Chess, makeUci } from 'chessops';
import { parseFen } from 'chessops/fen';
import { FakeEngine, FakeTime, fakeDrawRules, seqIds } from './helpers';
import type { MoveDecision, MoveRequest } from '../../src/shared/ports';
import type { GameMode } from '../../src/shared/types';

/** A legal non-promoting move picked from a counter (so 30 plies never end the game or need a promotion piece). */
let counter = 0;
function pickLegal(fen: string): string {
  const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
  const all: string[] = [];
  for (const [from, dests] of pos.allDests()) for (const to of dests) {
    const isPawn = pos.board.getRole(from) === 'pawn';
    if (isPawn && (to >> 3 === 0 || to >> 3 === 7)) continue;
    all.push(makeUci({ from, to }));
  }
  return all[(counter++ * 7) % all.length]!;
}
class PickEngine extends FakeEngine {
  override async chooseMove(req: MoveRequest): Promise<MoveDecision> { this.script.push(pickLegal(req.fen)); return super.chooseMove(req); }
}

async function setup(mode: GameMode) {
  const db = await freshDb();
  const time = new FakeTime();
  const svc = new GameService({ db, time, ids: seqIds(), drawRules: fakeDrawRules(), engine: new PickEngine(time) });
  const { game } = await svc.createGame({ mode, engineProfile: 'LADDER_CLUB_PLUS', playerColor: 'WHITE', timeControl: { initialSec: 900, incrementSec: 10 } });
  let fen = (await svc.getActiveGame())!.fen;
  const play = async (n: number) => {
    for (let i = 0; i < n; i++) {
      const v = await svc.getActiveGame();
      if (!v) throw new Error('game ended early');
      fen = v.fen;
      await svc.commitMove({ gameId: game.gameId, uci: pickLegal(fen), clientMoveId: `c${Math.random()}` });
    }
  };
  return { db, svc, time, gameId: game.gameId, play };
}
const plies = async (db: Awaited<ReturnType<typeof freshDb>>, id: string) => Number((await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM game_moves WHERE game_id = ?', [id]))!.c);

describe('Bridge cap', () => {
  it('is 15 moves each (30 plies)', () => { expect(BRIDGE_CAP_PLIES).toBe(30); });

  it('refuses before the cap and for other modes', async () => {
    const b = await setup('BRIDGE');
    await b.play(3);
    await expect(b.svc.endBridgeAtCap(b.gameId)).rejects.toMatchObject({ code: 'BRIDGE_CAP_NOT_REACHED' });
    const s = await setup('SPARRING');
    await s.play(15);
    await expect(s.svc.endBridgeAtCap(s.gameId)).rejects.toMatchObject({ code: 'NOT_A_BRIDGE_GAME' });
    expect((await s.svc.getActiveGame())?.gameId).toBe(s.gameId); // still active, nothing happened
  });

  it('ends a Bridge game at the cap with result "*", keeps every move, and cannot be reopened or continued', async () => {
    const b = await setup('BRIDGE');
    await b.play(15); // 15 player moves + 15 engine replies
    expect(await plies(b.db, b.gameId)).toBe(30);
    const end = await b.svc.endBridgeAtCap(b.gameId);
    expect(end).toMatchObject({ status: 'COMPLETED', result: '*', terminationReason: 'BRIDGE_CAP' });
    expect(await plies(b.db, b.gameId)).toBe(30); // nothing removed or reversed
    const row = (await b.db.get<{ pgn_full: string; status: string; result: string }>('SELECT pgn_full, status, result FROM games WHERE id = ?', [b.gameId]))!;
    expect(row.pgn_full).toMatch(/\[Result "\*"\]/);
    expect(row.pgn_full.trim().endsWith('*')).toBe(true);
    expect(await b.svc.getActiveGame()).toBeNull();
    await expect(b.svc.commitMove({ gameId: b.gameId, uci: 'a2a3', clientMoveId: 'late' })).rejects.toBeTruthy();
    await expect(b.db.run("UPDATE games SET status = 'ACTIVE' WHERE id = ?", [b.gameId])).rejects.toThrow(/ACTIVE to COMPLETED/); // zero-takeback trigger
    // the finished exercise can be reviewed like any completed game
    expect((await b.svc.getReview(b.gameId)).moves).toHaveLength(30);
  });

  it('SQL still refuses a no-result completion for other modes and for a Bridge game below the cap (migration 003)', async () => {
    const s = await setup('SPARRING');
    await s.play(2);
    await expect(s.db.run("UPDATE games SET status = 'COMPLETED', result = '*', termination_reason = 'BRIDGE_CAP' WHERE id = ?", [s.gameId])).rejects.toThrow(/ACTIVE to COMPLETED/);
    const b = await setup('BRIDGE');
    await b.play(5);
    await expect(b.db.run("UPDATE games SET status = 'COMPLETED', result = '*', termination_reason = 'BRIDGE_CAP' WHERE id = ?", [b.gameId])).rejects.toThrow(/ACTIVE to COMPLETED/);
    await expect(b.db.run("UPDATE games SET status = 'COMPLETED', result = '*', termination_reason = 'OTHER' WHERE id = ?", [b.gameId])).rejects.toThrow(/ACTIVE to COMPLETED/);
  });
});
