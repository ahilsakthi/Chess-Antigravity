import { applyRootCauses, findRootCauses, renderRootCauseChain, type MoveRecord } from '../../src/domain/rootCause';
import { verifySan } from '../../src/domain/coachTemplates';
import { freshDb } from '../shared/testDb';
import { insertGame } from './fixtures';

const fenAt = (ply: number) => `8/8/8/8/8/8/8/K6k ${ply % 2 === 1 ? 'w' : 'b'} - - 0 ${Math.floor((ply + 1) / 2)}`;
function game(spec: Record<number, Partial<MoveRecord>>, plies = 30): MoveRecord[] {
  const out: MoveRecord[] = [];
  for (let p = 1; p <= plies; p++) {
    out.push({ id: `m${p}`, ply: p, side: p % 2 === 1 ? 'WHITE' : 'BLACK', fenBefore: fenAt(p), uci: 'a1a2', san: `Ka${p % 7 + 1}`,
      deltaW: 1, pci: 30, structuralFlags: [], ...spec[p] });
  }
  return out;
}

describe('Root-Cause Backtracker (BRD §3.5, FR-COACH-08)', () => {
  it('tags the earliest qualifying earlier move of a synthetic collapse', () => {
    const moves = game({
      11: { deltaW: 8, structuralFlags: ['ISOLATED_PAWN_CREATED'], san: 'c5' },
      15: { deltaW: 7, structuralFlags: ['KING_SHELTER_WEAKENED'] },
      19: { deltaW: 9 },                                    // slide without structure: not a root
      21: { deltaW: 30, san: 'Qxb7' },                      // terminal blunder (move 11)
    });
    const links = findRootCauses(moves, 'WHITE');
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ rootMoveId: 'm11', terminalMoveId: 'm21', flags: ['ISOLATED_PAWN_CREATED'], triggers: ['DELTA_W>=6'] });
    expect(links[0]!.slideMoveIds).toEqual(expect.arrayContaining(['m19', 'm15', 'm11']));
    const { text, templateId } = renderRootCauseChain(links[0]!, moves);
    expect(templateId).toBe('rc.isolated');
    expect(text).toContain('Move 11 (Qxb7)');
    expect(text).toContain('move 6 (c5)');
    expect(verifySan(text, ['c5', 'Qxb7']).ok).toBe(true);
  });

  it('only looks back 6 player moves', () => {
    const moves = game({ 3: { deltaW: 10, structuralFlags: ['CASTLING_RIGHTS_LOST'] }, 17: { deltaW: 25 } });
    expect(findRootCauses(moves, 'WHITE')).toEqual([]);
  });

  it('accepts an opponent initiative spike (PCI +20) instead of ΔW >= 6', () => {
    const moves = game({ 9: { deltaW: 2, pci: 30, structuralFlags: ['OPEN_FILE_SURRENDERED'] }, 10: { pci: 55 }, 13: { deltaW: 2, winProbBefore: 40, winProbAfter: 20 } });
    const links = findRootCauses(moves, 'WHITE');
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ rootMoveId: 'm9', terminalMoveId: 'm13', triggers: ['PCI_SPIKE>=20'] });
  });

  it('ignores structural flags without ΔW or PCI support, and opponent moves', () => {
    const moves = game({ 9: { deltaW: 2, structuralFlags: ['BACKWARD_PAWN_CREATED'] }, 10: { deltaW: 9, structuralFlags: ['ISOLATED_PAWN_CREATED'] }, 13: { deltaW: 40 } });
    expect(findRootCauses(moves, 'WHITE')).toEqual([]);
  });

  it('computes structural flags from FEN when not supplied and persists links', async () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const moves = game({ 3: { fenBefore: fen, uci: 'e1e2', san: 'Ke2', deltaW: 7, structuralFlags: undefined }, 7: { deltaW: 35 } }, 8);
    const links = findRootCauses(moves, 'WHITE');
    expect(links).toMatchObject([{ rootMoveId: 'm3', terminalMoveId: 'm7', flags: ['CASTLING_RIGHTS_LOST'] }]);
    const db = await freshDb();
    await insertGame(db, 'g', moves.map((m) => ({ id: m.id, ply: m.ply, side: m.side, fen: m.fenBefore, uci: m.uci, san: m.san })));
    await applyRootCauses(db, links);
    const row = await db.get<{ is_root_cause: number; linked_terminal_move_id: string }>("SELECT is_root_cause, linked_terminal_move_id FROM game_moves WHERE id = 'm3'");
    expect(row).toEqual({ is_root_cause: 1, linked_terminal_move_id: 'm7' });
  });
});
