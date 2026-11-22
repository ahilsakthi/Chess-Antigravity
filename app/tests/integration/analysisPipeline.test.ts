// Post-game analysis pipeline with the real Node Stockfish engine at small depth (BRD §5.1, §3.1, §3.4, §3.5).
import { createNodeEngine } from '../../src/engine/nodeEngine';
import { CoachService } from '../../src/services/coachService';
import { TrainingServices } from '../../src/services/trainingServices';
import { AnalysisPipeline, timeFlagKind, type CloudEvalPort } from '../../src/services/analysisPipeline';
import { importPgn } from '../../src/lichess/gamesSync';
import { exportGamePgn } from '../../src/lichess/pgnExport';
import { GamesRepo } from '../../src/data/repositories/gamesRepo';
import type { AnalysisResult, UciEngine } from '../../src/shared/types';
import type { Db } from '../../src/shared/platform';
import { freshDb } from '../shared/testDb';
import { FakeTime, seqIds } from '../data/helpers';

// 3...Nf6?? allows 4.Qxf7#. The player is Black.
const SCHOLAR = `[Event "Club"]
[White "Opp"]
[Black "Me"]
[Result "1-0"]
[TimeControl "900+10"]

1. e4 { [%clk 0:15:00] } e5 { [%clk 0:14:55] } 2. Qh5 { [%clk 0:14:50] } Nc6 { [%clk 0:14:40] } 3. Bc4 { [%clk 0:14:45] } Nf6 { [%clk 0:14:38] } 4. Qxf7# 1-0`;

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function build(db: Db, eng: UciEngine, cloud?: CloudEvalPort | null) {
  const time = new FakeTime();
  const ids = seqIds('p');
  const coach = new CoachService({ analysis: eng, depth: 8, db, ids });
  const training = new TrainingServices({ db, time, ids });
  return new AnalysisPipeline({
    db, analysis: eng, coach, journal: training.journal, debrief: training.openings, budget: () => ({ depth: 8 }),
    cloud: cloud ?? null, isOnline: async () => !!cloud, time, ids,
  });
}

describe('AnalysisPipeline (Node engine, depth 8)', () => {
  let eng: UciEngine;
  beforeAll(async () => { eng = await createNodeEngine(); }, 60000);
  afterAll(async () => { await eng.quit(); });

  it('imported OTB game: evals (mover perspective), tiers, autopsy + journal for the blunder, status transitions, PGN [%eval] in White view', async () => {
    const db = await freshDb();
    await db.run("INSERT INTO player_profile (id, display_name, reported_lichess_rapid) VALUES (1, 'Me', 1608)");
    const imp = await importPgn(db, SCHOLAR, { playerName: 'Me' });
    expect(imp.gameIds).toHaveLength(1);
    const gameId = imp.gameIds[0]!;
    expect((await new GamesRepo(db).getById(gameId))!.analysisStatus).toBe('PENDING');

    const reports = await build(db, eng).analysePending();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ gameId, outcome: 'DONE', autopsies: 1, journalItems: 1 });

    const g = (await new GamesRepo(db).getById(gameId))!;
    expect(g.analysisStatus).toBe('DONE');
    expect(g.evalAtMove15).toBeNull(); // game shorter than 15 moves
    const moves = await db.all<{ ply: number; side: string; san: string; eval_before_cp: number; eval_after_cp: number; mistake_tier: string; win_prob_drop: number; best_move_uci: string; phase: string; complexity_index: number | null }>(
      'SELECT ply, side, san, eval_before_cp, eval_after_cp, mistake_tier, win_prob_drop, best_move_uci, phase, complexity_index FROM game_moves WHERE game_id = ? ORDER BY ply', [gameId]);
    const nf6 = moves.find((m) => m.san === 'Nf6')!;
    expect(nf6.side).toBe('BLACK');
    expect(nf6.mistake_tier).toBe('BLUNDER');
    expect(nf6.win_prob_drop).toBeGreaterThanOrEqual(22);
    expect(nf6.eval_after_cp).toBe(-1000);          // MOVER (Black) is getting mated
    expect(nf6.eval_before_cp).toBeGreaterThan(-300); // Black was fine before (mover's view)
    expect(nf6.best_move_uci).not.toBe('g8f6');
    expect(nf6.phase).toBe('OPENING');
    const mate = moves.find((m) => m.san === 'Qxf7#')!;
    expect(mate.eval_after_cp).toBe(1000);            // MOVER (White) mates
    expect(moves.every((m) => m.complexity_index === null || (m.complexity_index >= 0 && m.complexity_index <= 100))).toBe(true);

    const aut = await db.all<{ game_move_id: string; generation_source: string }>('SELECT a.game_move_id, a.generation_source FROM coaching_autopsies a');
    expect(aut).toHaveLength(1);
    const journal = await db.all<{ mistake_tier: string; player_color: string; autopsy_id: string | null; best_line_uci: string }>('SELECT * FROM mistake_journal');
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ mistake_tier: 'BLUNDER', player_color: 'BLACK' });
    expect(journal[0]!.autopsy_id).not.toBeNull();
    expect(JSON.parse(journal[0]!.best_line_uci)).toEqual([nf6.best_move_uci]);

    // Opening debrief ran (no repertoire → NONE / null exit).
    const deb = await db.get<{ repertoire_exit_by: string | null }>('SELECT repertoire_exit_by FROM games WHERE id = ?', [gameId]);
    expect(deb!.repertoire_exit_by === null || ['PLAYER', 'OPPONENT', 'NONE'].includes(deb!.repertoire_exit_by)).toBe(true);

    // PGN export converts the mover-perspective eval to White's view: after 3...Nf6 White is winning (+10.0).
    const pgn = await exportGamePgn(db, gameId);
    expect(pgn).toMatch(/Nf6 \$4 \{[^}]*\[%eval 10\.00/);

    // Idempotent: a second run is skipped (DONE).
    expect(await build(db, eng).analysePending()).toEqual([]);
  }, 120000);

  it('uses Lichess cloud eval first when online and yields to a live game', async () => {
    const db = await freshDb();
    const imp = await importPgn(db, SCHOLAR, { playerColor: 'BLACK' });
    const gameId = imp.gameIds[0]!;
    const asked: string[] = [];
    const cloud: CloudEvalPort = {
      async evaluate(fen): Promise<AnalysisResult | null> {
        asked.push(fen);
        if (fen !== START) return null; // not in the cloud → on-device engine
        return { fen, depth: 40, engine: 'LICHESS_CLOUD', lines: [
          { moves: ['e2e4'], cp: 30, mate: null, depth: 40, multipv: 1 }, { moves: ['d2d4'], cp: 25, mate: null, depth: 40, multipv: 2 }] };
      },
    };
    const rep = await build(db, eng, cloud).onGameCompleted(gameId);
    expect(rep.outcome).toBe('DONE');
    expect(rep.cloudPositions).toBe(1);
    expect(asked.length).toBeGreaterThan(1);
    const e4 = await db.get<{ eval_before_cp: number }>('SELECT eval_before_cp FROM game_moves WHERE game_id = ? AND ply = 1', [gameId]);
    expect(e4!.eval_before_cp).toBe(30);

    // A live game makes the pipeline yield and leave the imported game PENDING.
    const db2 = await freshDb();
    const g2 = (await importPgn(db2, SCHOLAR, { playerColor: 'BLACK' })).gameIds[0]!;
    await db2.run(`INSERT INTO games (id, source, player_color, opponent_name, time_control_initial_sec, time_control_increment_sec,
      starting_fen, current_fen, white_clock_ms, black_clock_ms, status, result, started_at)
      VALUES ('live', 'IN_APP_SPARRING', 'WHITE', 'x', 60, 0, ?, ?, 60000, 60000, 'ACTIVE', '*', '2026-11-21T00:00:00Z')`, [START, START]);
    const r2 = await build(db2, eng).onGameCompleted(g2);
    expect(r2.outcome).toBe('YIELDED');
    expect((await new GamesRepo(db2).getById(g2))!.analysisStatus).toBe('PENDING');
  }, 120000);

  it('time-flag kind: 90+30 classical, 15+10 rapid, 3+2 other', () => {
    expect(timeFlagKind({ initialSec: 5400, incrementSec: 30 })).toBe('CLASSICAL');
    expect(timeFlagKind({ initialSec: 900, incrementSec: 10 })).toBe('RAPID');
    expect(timeFlagKind({ initialSec: 180, incrementSec: 2 })).toBe('OTHER');
  });
});
