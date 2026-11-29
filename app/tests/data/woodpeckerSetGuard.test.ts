// Audit L3 (migration 005): a locked Woodpecker set cannot be deleted row by row; the whole-database wipe still works and
// puts the guard back.
import { freshDb } from '../shared/testDb';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { BackupService } from '../../src/services/backup';
import { FakeTime, MemorySecretStore, seqIds } from './helpers';
import type { Db } from '../../src/shared/platform';

async function lockedSet(db: Db, id = 'ws') {
  await db.run('INSERT INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES (?, ?, 1500, 1700)', [id, 'Set']);
  for (let i = 0; i < 300; i++) {
    await db.run(`INSERT OR IGNORE INTO puzzles (puzzle_id, fen, moves_uci, rating, rating_deviation, popularity, nb_plays, themes) VALUES (?, 'f', '["e2e4"]', 1600, 80, 90, 1000, '["fork"]')`, [`p${id}${i}`]);
    await db.run('INSERT INTO woodpecker_set_puzzles (set_id, puzzle_id, position) VALUES (?, ?, ?)', [id, `p${id}${i}`, i]);
  }
  await db.run("UPDATE woodpecker_sets SET locked_at = '2026-11-20T00:00:00.000Z', status = 'ACTIVE' WHERE id = ?", [id]);
  await db.run("INSERT INTO woodpecker_cycles (id, set_id, cycle_number, target_duration_days, total_puzzles) VALUES (?, ?, 1, 28, 300)", [`wc-${id}`, id]);
}
const triggerCount = async (db: Db) => Number((await db.get<{ c: number }>("SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name='trg_wp_no_delete_locked_set'"))!.c);
const svc = (db: Db) => new BackupService({ db, secretStore: new MemorySecretStore(), time: new FakeTime(), ids: seqIds('w'), openBytes: (b) => openSqlJsDb(b) });

describe('locked Woodpecker sets cannot be deleted (migration 005)', () => {
  it('DELETE of a locked set is refused, with its puzzles and cycles intact; INSERT OR REPLACE too', async () => {
    const db = await freshDb();
    await lockedSet(db);
    await expect(db.run("DELETE FROM woodpecker_sets WHERE id = 'ws'")).rejects.toThrow(/locked: it cannot be deleted/);
    await expect(db.run("INSERT OR REPLACE INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES ('ws', 'New', 1, 2)")).rejects.toThrow();
    expect(Number((await db.get<{ c: number }>("SELECT COUNT(*) c FROM woodpecker_set_puzzles WHERE set_id = 'ws'"))!.c)).toBe(300);
    expect(Number((await db.get<{ c: number }>("SELECT COUNT(*) c FROM woodpecker_cycles WHERE set_id = 'ws'"))!.c)).toBe(1);
  });

  it('an unlocked (draft) set can still be deleted', async () => {
    const db = await freshDb();
    await db.run("INSERT INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES ('d', 'Draft', 1500, 1700)");
    await db.run("DELETE FROM woodpecker_sets WHERE id = 'd'");
    expect(await db.get("SELECT 1 FROM woodpecker_sets WHERE id = 'd'")).toBeUndefined();
  });

  it('Delete all data still wipes a locked set and re-installs the guard', async () => {
    const db = await freshDb();
    await lockedSet(db);
    await svc(db).deleteAllData(new MemorySecretStore());
    expect(await db.get('SELECT 1 FROM woodpecker_sets')).toBeUndefined();
    expect(await triggerCount(db)).toBe(1);
    await lockedSet(db, 'again');
    await expect(db.run("DELETE FROM woodpecker_sets WHERE id = 'again'")).rejects.toThrow(/cannot be deleted/);
  });

  it('a failed wipe rolls back, including the guard drop', async () => {
    const db = await freshDb();
    await lockedSet(db);
    await db.run("INSERT INTO audit_log (id, event, detail, created_at) VALUES ('a1', 'X', '{}', '2026-11-21T00:00:00Z')");
    await db.run("CREATE TRIGGER boom BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'boom'); END");
    await expect(svc(db).deleteAllData(new MemorySecretStore())).rejects.toThrow(/boom/);
    expect(await triggerCount(db)).toBe(1);
    expect(Number((await db.get<{ c: number }>("SELECT COUNT(*) c FROM woodpecker_sets"))!.c)).toBe(1);
    await expect(db.run("DELETE FROM woodpecker_sets WHERE id = 'ws'")).rejects.toThrow(/cannot be deleted/);
  });
});
