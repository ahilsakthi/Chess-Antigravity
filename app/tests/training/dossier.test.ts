// FR-OPEN-09 (offline PGN path)
import { describe, expect, it } from 'vitest';
import { freshDb } from '../shared/testDb';
import { FakeTime, seqIds } from './helpers';
import { buildDossier, KILL_PREP_MINUTES } from '../../src/domain/dossier';

const g = (white: string, black: string, result: string, moves: string, extra = '') =>
  `[Event "Club"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n[TimeControl "600+5"]\n${extra}\n${moves} ${result}\n`;

export const SAMPLE_PGN = [
  g('Rival', 'Me', '0-1', '1. e4 { [%clk 0:09:58] } e5 { [%clk 0:09:59] } 2. Nf3 { [%clk 0:09:40] } Nc6 { [%clk 0:09:50] } 3. Bb5 { [%clk 0:09:00] } a6 { [%clk 0:09:45] }', '[ECO "C60"]'),
  g('Rival', 'Me', '0-1', '1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6', '[ECO "C65"]'),
  g('Rival', 'Someone', '1-0', '1. e4 { [%clk 0:09:00] } c5 { [%clk 0:09:59] } 2. Nf3 { [%clk 0:02:00] } d6 { [%clk 0:09:50] } 3. d4 { [%clk 0:00:50] } cxd4 { [%clk 0:09:40] }', '[ECO "B50"]'),
  g('Me', 'rival', '1-0', '1. d4 Nf6 2. c4 g6 3. Nc3 Bg7', '[ECO "E60"]'),
  g('Other', 'Rival', '1-0', '1. d4 Nf6 2. c4 e6 3. Nf3 b6', '[ECO "E12"]'),
  g('Me', 'Rival', '0-1', '1. e4 c6 2. d4 d5 3. e5 Bf5', '[ECO "B12"]'),
  g('Someone', 'Else', '1-0', '1. c4 e5 2. Nc3 Nf6'),
].join('\n');

describe('opponent dossier', () => {
  it('builds trees by colour, weakest lines, clock profile and an exact 30-minute Kill-Prep set', async () => {
    const db = await freshDb(); const time = new FakeTime(); const ids = seqIds();
    const d = await buildDossier(db, ids, time, { opponentName: 'Rival', lichessUsername: 'rival_lc', pgnText: SAMPLE_PGN });
    expect(d.gamesAnalyzed).toBe(6);
    expect(d.trees.asWhite[0]).toMatchObject({ san: 'e4', games: 3 });
    expect(d.trees.asWhite[0]!.children.map((c) => c.san)).toEqual(['e5', 'c5']);
    expect(d.trees.asBlack.map((n) => n.san)).toEqual(['d4', 'e4']);

    expect(d.weakestLines).toHaveLength(2);
    const asWhite = d.weakestLines.find((l) => l.opponentColor === 'WHITE')!;
    expect(asWhite).toMatchObject({ sanLine: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], games: 2, opponentScorePct: 0 });
    const asBlack = d.weakestLines.find((l) => l.opponentColor === 'BLACK')!;
    expect(asBlack).toMatchObject({ sanLine: ['d4', 'Nf6', 'c4'], games: 2, opponentScorePct: 0 });

    expect(d.clockProfile.gamesWithClocks).toBe(2);
    expect(d.clockProfile.timeTroubleRate).toBe(0.5);
    expect(d.clockProfile.avgSecondsPerMove!.opening).toBeGreaterThan(0);

    expect(d.killPrep.reduce((a, x) => a + x.minutes, 0)).toBe(KILL_PREP_MINUTES);
    expect(d.killPrep[0]).toMatchObject({ kind: 'WEAK_LINE', playerColor: 'BLACK' });
    expect(d.killPrep.some((x) => x.kind === 'EXPECTED_LINE' && x.playerColor === 'WHITE')).toBe(true);
    expect(d.killPrep.some((x) => x.kind === 'CLOCK_PLAN')).toBe(true);
    for (const x of d.killPrep.filter((k) => k.fen)) expect(x.fen).toMatch(/ [wb] /);

    const row = await db.get<{ games_analyzed_count: number; weakest_lines: string; recommended_kill_prep: string; clock_profile: string }>('SELECT * FROM opponent_dossiers WHERE id = ?', [d.id]);
    expect(row!.games_analyzed_count).toBe(6);
    expect(JSON.parse(row!.recommended_kill_prep)).toHaveLength(d.killPrep.length);
    // rebuilding updates the same dossier
    const again = await buildDossier(db, ids, time, { opponentName: 'Rival', lichessUsername: 'rival_lc', pgnText: SAMPLE_PGN });
    expect(again.id).toBe(d.id);
    await expect(buildDossier(db, ids, time, { opponentName: 'Nobody', pgnText: SAMPLE_PGN })).rejects.toThrow(/NO_GAMES/);
  });
});
