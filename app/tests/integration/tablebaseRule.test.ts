// BRD §3.1: dropping a tablebase win into a loss is a Blunder (pipeline + coach), within the stated limits.
import { createNodeEngine } from '../../src/engine/nodeEngine';
import { CoachService } from '../../src/services/coachService';
import { TrainingServices } from '../../src/services/trainingServices';
import { AnalysisPipeline } from '../../src/services/analysisPipeline';
import { inTablebaseScope, tablebaseWinToLoss } from '../../src/services/tablebaseRule';
import { importPgn } from '../../src/lichess/gamesSync';
import type { TablebasePort, TablebaseResult } from '../../src/shared/ports';
import type { UciEngine } from '../../src/shared/types';
import { freshDb } from '../shared/testDb';
import { FakeTime, seqIds } from '../data/helpers';

const KQK = '8/8/8/4k3/8/8/8/4K2Q w - - 0 1';
const PGN = `[Event "x"]\n[White "Me"]\n[Black "Opp"]\n[Result "1/2-1/2"]\n[SetUp "1"]\n[FEN "${KQK}"]\n\n1. Qh5+ Kd6 2. Qf5 Kc6 1/2-1/2`;

class Tb implements TablebasePort {
  calls: string[] = [];
  constructor(private readonly wdl: (fen: string) => number | null) {}
  async probe(fen: string): Promise<TablebaseResult | null> {
    this.calls.push(fen);
    const w = this.wdl(fen);
    return w === null ? null : { wdl: w, dtz: 5, bestMoves: [], category: w === 2 ? 'win' : w === -2 ? 'loss' : 'draw' };
  }
}

describe('tablebase win -> loss rule', () => {
  it('scope: <= 7 pieces and no castling rights', () => {
    expect(inTablebaseScope(KQK)).toBe(true);
    expect(inTablebaseScope('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBe(false);
    expect(inTablebaseScope('4k2r/8/8/8/8/8/8/4K3 b k - 0 1')).toBe(false);
  });

  it('verdict: true win before AND the opponent winning after; draws, cursed wins, silence and out-of-scope positions give none', async () => {
    const after = '8/8/8/4k2Q/8/8/8/4K3 b - - 1 1';
    expect(await tablebaseWinToLoss(new Tb(() => 2), KQK, after)).toBe(true);
    expect(await tablebaseWinToLoss(new Tb((f) => (f === KQK ? 2 : 0)), KQK, after)).toBe(false); // win -> draw is graded by dW
    expect(await tablebaseWinToLoss(new Tb((f) => (f === KQK ? 0 : 2)), KQK, after)).toBe(false); // was not a win
    expect(await tablebaseWinToLoss(new Tb((f) => (f === KQK ? 2 : 1)), KQK, after)).toBe(false); // cursed win for them = draw in practice
    expect(await tablebaseWinToLoss(new Tb(() => null), KQK, after)).toBe(false);                  // offline / no answer
    expect(await tablebaseWinToLoss(null, KQK, after)).toBe(false);
    const tb = new Tb(() => 2);
    expect(await tablebaseWinToLoss(tb, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', after)).toBe(false);
    expect(tb.calls).toEqual([]);
    expect(await tablebaseWinToLoss({ probe: async () => { throw new Error('x'); } }, KQK, after)).toBe(false);
  });

  describe('with the engine', () => {
    let eng: UciEngine;
    beforeAll(async () => { eng = await createNodeEngine(); }, 60000);
    afterAll(async () => { await eng.quit(); });

    const run = async (tb: TablebasePort | null) => {
      const db = await freshDb();
      await db.run("INSERT INTO player_profile (id, display_name, reported_lichess_rapid) VALUES (1, 'Me', 1608)");
      const id = (await importPgn(db, PGN, { playerName: 'Me' })).gameIds[0]!;
      const time = new FakeTime(); const ids = seqIds('t');
      const coach = new CoachService({ analysis: eng, depth: 6, db, ids, tablebase: tb });
      const training = new TrainingServices({ db, time, ids });
      const rep = await new AnalysisPipeline({ db, analysis: eng, coach, journal: training.journal, budget: () => ({ depth: 6 }), cloud: null, time, ids, tablebase: tb }).analyseGame(id);
      expect(rep.outcome).toBe('DONE');
      const m1 = await db.get<{ mistake_tier: string }>('SELECT mistake_tier FROM game_moves WHERE game_id = ? AND ply = 1', [id]);
      return { tier: m1!.mistake_tier, db, id };
    };

    it('the pipeline grades the move a Blunder when the tablebase says win -> loss, and not without it', async () => {
      expect((await run(null)).tier).not.toBe('BLUNDER');
      const tb = new Tb(() => 2);
      const r = await run(tb);
      expect(r.tier).toBe('BLUNDER');
      expect(tb.calls.length).toBeGreaterThan(0);
      expect((await run(new Tb(() => null))).tier).not.toBe('BLUNDER'); // no tablebase answer (offline): graded by dW alone
    }, 120000);

    it('the coach autopsy carries the same tier', async () => {
      const coach = new CoachService({ analysis: eng, depth: 6, tablebase: new Tb(() => 2) });
      const out = await coach.autopsy({ fenBefore: KQK, playedUci: 'h1h5', moverColor: 'WHITE' });
      expect(out.factSheet.error_tier).toBe('BLUNDER');
      const plain = await new CoachService({ analysis: eng, depth: 6 }).autopsy({ fenBefore: KQK, playedUci: 'h1h5', moverColor: 'WHITE' });
      expect(plain.factSheet.error_tier).not.toBe('BLUNDER');
    }, 60000);
  });
});
