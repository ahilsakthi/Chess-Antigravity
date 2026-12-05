// M-8 trap alerts (FR-OPEN-07) and M-9 line -> model-game links (FR-OPEN-03), derived from shipped content.
import { seedContent } from '../../src/data/seedContent';
import { createRepertoire, importRepertoirePgn } from '../../src/domain/srsScheduler';
import { listTrapAlerts, modelGamesForNode } from '../../src/domain/trapAlerts';
import { freshDb } from '../shared/testDb';
import { FakeTime, seqIds } from '../data/helpers';

async function spanish() {
  const db = await freshDb();
  const time = new FakeTime();
  const ids = seqIds('t');
  await seedContent(db, { time });
  const rep = await createRepertoire(db, ids, time, { name: 'Spanish', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'CLASSICAL_PRIMARY' });
  await importRepertoirePgn(db, ids, time, rep, '[ECO "C88"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *');
  const { attachOpeningBriefings } = await import('../../src/data/seedContent');
  await attachOpeningBriefings(db);
  return { db, rep, ids, time };
}

describe('trap & anti-theory alerts', () => {
  it('turns the shipped briefing\'s opponent threats into alerts on the line it is attached to', async () => {
    const { db, rep } = await spanish();
    const alerts = await listTrapAlerts(db);
    expect(alerts.length).toBeGreaterThan(0);
    const a = alerts[0]!;
    expect(a).toMatchObject({ arsenalId: rep, arsenalName: 'Spanish', source: 'BRIEFING', playerColor: 'WHITE' });
    expect(a.alerts.join(' ')).toMatch(/g4|a5|d5/);
    expect(await listTrapAlerts(db, 'nope')).toEqual([]);
  });

  it('the player\'s own trap notes (trap_alerts column) win over the briefing', async () => {
    const { db, rep } = await spanish();
    const node = (await db.get<{ id: string }>('SELECT id FROM repertoire_nodes WHERE repertoire_id = ? AND is_player_move = 1 ORDER BY ply LIMIT 1', [rep]))!;
    await db.run('UPDATE repertoire_nodes SET trap_alerts = ? WHERE id = ?', [JSON.stringify(['Watch for the Noah\'s Ark trap', { text: 'Do not grab the e5 pawn too early' }]), node.id]);
    const alerts = await listTrapAlerts(db, rep, [node.id]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ source: 'REPERTOIRE_NOTE', alerts: ["Watch for the Noah's Ark trap", 'Do not grab the e5 pawn too early'] });
  });

  it('the move number is the fullmove counter of the position before the move (not ceil(ply / 2))', async () => {
    const { db, rep } = await spanish();
    const node = (await db.get<{ id: string; fen_before: string; ply: number }>('SELECT id, fen_before, ply FROM repertoire_nodes WHERE repertoire_id = ? AND is_player_move = 1 ORDER BY ply LIMIT 1', [rep]))!;
    await db.run('UPDATE repertoire_nodes SET trap_alerts = ?, fen_before = ? WHERE id = ?', [JSON.stringify(['x']), node.fen_before.replace(/\d+$/, '9'), node.id]);
    expect((await listTrapAlerts(db, rep, [node.id]))[0]!.moveNumber).toBe(9);
    await db.run('UPDATE repertoire_nodes SET fen_before = ? WHERE id = ?', ['garbage', node.id]);
    expect((await listTrapAlerts(db, rep, [node.id]))[0]!.moveNumber).toBe(Math.ceil(node.ply / 2)); // fallback: standard start
  });

  it('nothing is invented for a repertoire without briefings or notes', async () => {
    const db = await freshDb();
    const time = new FakeTime();
    const ids = seqIds('x');
    const rep = await createRepertoire(db, ids, time, { name: 'Odd', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'SURPRISE_SIDELINE' });
    await importRepertoirePgn(db, ids, time, rep, '1. b3 e5 2. Bb2 Nc6 *');
    expect(await listTrapAlerts(db)).toEqual([]);
  });
});

describe('line -> model game links', () => {
  it('links a Closed Spanish line to the shipped GM Solitaire model game(s) by ECO', async () => {
    const { db, rep } = await spanish();
    const node = (await db.get<{ id: string }>('SELECT id FROM repertoire_nodes WHERE repertoire_id = ? AND is_player_move = 1 ORDER BY ply LIMIT 1', [rep]))!;
    const games = await modelGamesForNode(db, node.id);
    expect(games.length).toBeGreaterThan(0);
    expect(games[0]).toMatchObject({ ecoCode: 'C84', gameTitle: expect.stringMatching(/Ruy Lopez/) });
    expect(new Set(games.map((g) => g.gameTitle)).size).toBe(games.length); // one row per game
    expect(await modelGamesForNode(db, 'no-such-node')).toEqual([]);
  });

  it('no link for a line whose ECO has no model game', async () => {
    const db = await freshDb();
    const time = new FakeTime(); const ids = seqIds('y');
    await seedContent(db, { time });
    const rep = await createRepertoire(db, ids, time, { name: 'Bird', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'SURPRISE_SIDELINE' });
    await importRepertoirePgn(db, ids, time, rep, '[ECO "A02"]\n\n1. f4 d5 *');
    const node = (await db.get<{ id: string }>('SELECT id FROM repertoire_nodes WHERE repertoire_id = ? ORDER BY ply LIMIT 1', [rep]))!;
    expect(await modelGamesForNode(db, node.id)).toEqual([]);
  });
});
