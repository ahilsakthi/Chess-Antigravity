// The shipped opening sets must be real: every line has to replay legally, and a new install must end up with eight
// usable sets. A fresh install used to show eight empty cards with no way to add a line (the add-lines box was not
// rendered when no set existed), which is what the app shipped as v1.0.13.
import { DEFAULT_ARSENALS } from '../../src/data/defaultArsenals';
import { createRepertoire, ensureDefaultArsenals, importRepertoirePgn, listRepertoires } from '../../src/domain/srsScheduler';
import { freshDb } from '../shared/testDb';
import { FakeTime as FakeClock, seqIds } from './helpers';

test('every default set has a name, a description and a legal PGN that imports without a skipped move', async () => {
  const db = await freshDb();
  const ids = seqIds();
  const time = new FakeClock();
  expect(DEFAULT_ARSENALS).toHaveLength(8);
  for (const d of DEFAULT_ARSENALS) {
    expect(d.name.length).toBeGreaterThan(0);
    expect(d.description.length).toBeGreaterThan(0);
    const id = await createRepertoire(db, ids, time, { name: d.name, color: d.color, coverage: d.coverage, arsenalType: d.arsenalType });
    const res = await importRepertoirePgn(db, ids, time, id, d.pgn);
    expect({ set: d.name, skipped: res.skippedMoves }).toEqual({ set: d.name, skipped: 0 });
    expect(res.nodesAdded).toBeGreaterThan(0);
  }
});

test('a fresh install gets four White and four Black sets, each with lines to drill', async () => {
  const db = await freshDb();
  const ids = seqIds();
  const time = new FakeClock();
  const report = await ensureDefaultArsenals(db, ids, time);
  expect(report.created).toBe(8);
  expect(report.skippedMoves).toBe(0);
  const reps = await listRepertoires(db);
  expect(reps.filter((r) => r.color === 'WHITE')).toHaveLength(4);
  expect(reps.filter((r) => r.color === 'BLACK')).toHaveLength(4);
  // One set of each arsenal type per colour, and every one of them has player moves to review.
  for (const color of ['WHITE', 'BLACK'] as const) {
    expect(new Set(reps.filter((r) => r.color === color).map((r) => r.arsenal_type)).size).toBe(4);
  }
  for (const r of reps) {
    const nodes = await db.all<{ is_player_move: number }>('SELECT is_player_move FROM repertoire_nodes WHERE repertoire_id = ?', [r.id]);
    expect(nodes.length).toBeGreaterThan(0);
    expect(nodes.some((n) => n.is_player_move === 1)).toBe(true);
  }
});

test('seeding again changes nothing: the player keeps their own sets, lines and review history', async () => {
  const db = await freshDb();
  const ids = seqIds();
  const time = new FakeClock();
  await ensureDefaultArsenals(db, ids, time);
  const before = await listRepertoires(db);
  // Pretend the player edited one set and drilled a node.
  const mine = before[0]!;
  await db.run('UPDATE repertoires SET name = ?, version = version + 1 WHERE id = ?', ['My own name', mine.id]);
  await db.run('UPDATE repertoire_nodes SET srs_repetitions = 3 WHERE repertoire_id = ?', [mine.id]);
  const again = await ensureDefaultArsenals(db, ids, time);
  expect(again.created).toBe(0);
  const after = await listRepertoires(db);
  expect(after).toHaveLength(before.length);
  expect(after.find((r) => r.id === mine.id)?.name).toBe('My own name');
  const drilled = await db.all<{ c: number }>('SELECT COUNT(*) AS c FROM repertoire_nodes WHERE repertoire_id = ? AND srs_repetitions = 3', [mine.id]);
  expect(Number(drilled[0]!.c)).toBeGreaterThan(0);
});
