import { parseComment, parsePgn } from 'chessops/pgn';
import { buildAnnotatedPgn, exportGamePgn } from '../../src/lichess/pgnExport';
import { importPgn } from '../../src/lichess/gamesSync';
import { freshDb } from '../shared/testDb';
import { seqIds } from './helpers';

describe('Annotated PGN export (FR-LICH-10)', () => {
  test('buildAnnotatedPgn writes [%eval], [%clk], [%cal] and comments', () => {
    const pgn = buildAnnotatedPgn({
      headers: [['White', 'A'], ['Black', 'B'], ['Result', '*']],
      moves: [
        { san: 'e4', evalCp: 25, clockMs: 598_000 },
        { san: 'f6', evalCp: 110, clockMs: 597_500, nags: [2], arrows: [{ orig: 'd1', dest: 'h5', brush: 'red' }], comment: 'Weakens e8-h5.' },
        { san: 'd4', evalMate: 7 },
      ],
    });
    expect(pgn).toContain('[%eval 0.25]');
    expect(pgn).toContain('[%clk 0:09:58]');
    expect(pgn).toContain('[%cal Rd1h5]');
    expect(pgn).toContain('[%eval #7]');
    expect(pgn).toContain('Weakens e8-h5.');
    expect(pgn).toContain('$2');
    const g = parsePgn(pgn)[0]!;
    const nodes = [...g.moves.mainline()];
    expect(nodes.map((n) => n.san)).toEqual(['e4', 'f6', 'd4']);
    const c = parseComment(nodes[1]!.comments![0]!);
    expect(c.shapes).toHaveLength(1);
    expect(c.clock).toBe(597.5);
  });

  test('exportGamePgn: tags, mover-perspective eval converted to White view, arrows and Root-Cause notes from the DB', async () => {
    const db = await freshDb();
    await db.run("INSERT INTO player_profile (id, display_name) VALUES (1, 'Ahil')");
    const r = await importPgn(db, '[White "Ahil"]\n[Black "Opp"]\n[Result "0-1"]\n[TimeControl "600+0"]\n[Date "2026.11.01"]\n\n1. e4 {[%clk 0:09:50]} e5 {[%clk 0:09:40]} 2. Qh5 {[%clk 0:09:30]} Nc6 {[%clk 0:09:20]} 0-1\n',
      { playerName: 'Ahil' }, { ids: seqIds('e') });
    const gameId = r.gameIds[0]!;
    const moves = await db.all<{ id: string; ply: number }>('SELECT id, ply FROM game_moves WHERE game_id = ? ORDER BY ply', [gameId]);
    const [m1, m2, m3, m4] = moves.map((m) => m.id);
    await db.run('UPDATE game_moves SET eval_after_cp = 30, analysis_depth = 18 WHERE id = ?', [m1]);
    await db.run('UPDATE game_moves SET eval_after_cp = -20, analysis_depth = 18 WHERE id = ?', [m2]); // black's view: worse for Black
    await db.run("UPDATE game_moves SET eval_after_cp = -40, is_root_cause = 1, linked_terminal_move_id = ?, mistake_tier = 'MISTAKE' WHERE id = ?", [m4, m3]);
    await db.run("UPDATE game_moves SET mistake_tier = 'BLUNDER' WHERE id = ?", [m4]);
    await db.run(`INSERT INTO coaching_autopsies (id, game_move_id, fact_sheet, layer1_tactical_refutation, layer2_positional_cause, layer3_missed_prophylaxis,
      layer4_superior_plan, board_arrows, template_ids, generation_source) VALUES ('a1', ?, '{}', 'The queen comes out too early.', '-', '-', '-', ?, '[]', 'DETERMINISTIC_TEMPLATE')`,
      [m3, JSON.stringify([{ orig: 'h5', dest: 'f7', brush: 'red' }, { orig: 'g1', dest: 'f3', brush: 'green' }])]);

    const pgn = await exportGamePgn(db, gameId);
    for (const tag of ['[White "Ahil"]', '[Black "Opp"]', '[Result "0-1"]', '[Date "2026.11.01"]', '[TimeControl "600+0"]', '[Annotator "Grandmaster Forge"]']) {
      expect(pgn).toContain(tag);
    }
    expect(pgn).toContain('[%eval 0.30,18]');
    expect(pgn).toContain('[%eval 0.20,18]'); // -20 from Black's view = +0.20 for White
    expect(pgn).toContain('[%eval -0.40]');
    expect(pgn).toContain('[%clk 0:09:50]');
    expect(pgn).toContain('[%cal Rh5f7,Gg1f3]');
    expect(pgn).toContain('The queen comes out too early.');
    expect(pgn).toContain('Root cause: the problem that decided 2...Nc6 started here.');
    expect(pgn).toContain('$2');
    expect(pgn).toContain('$4');
    expect(parsePgn(pgn)[0]!.headers.get('White')).toBe('Ahil');
  });
});
