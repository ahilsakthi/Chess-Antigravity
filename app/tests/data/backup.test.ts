// FR-DATA-01 / FR-DATA-03 / Invariant 4: backup round-trip, restore validation, delete-all.
import { freshDb } from '../shared/testDb';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { BackupService, LICHESS_TOKEN_KEY, sha256Hex, tableCounts, tablesContaining } from '../../src/services/backup';
import { GameService } from '../../src/services/gameService';
import { FakeEngine, FakeTime, MemorySecretStore, fakeDrawRules, seqIds } from './helpers';
import type { Db } from '../../src/shared/platform';

const TOKEN = 'lip_SuperSecretToken123';

async function seed(db: Db, time: FakeTime, opts: { finishGame?: boolean; lockedWoodpecker?: boolean } = {}) {
  await db.run("INSERT INTO player_profile (id, display_name, reported_lichess_rapid) VALUES (1, 'Ahil', 1608)");
  await db.run(`INSERT INTO lichess_link (id, lichess_username, scopes) VALUES (1, 'player1', '["study:read"]')`);
  const svc = new GameService({ db, time, ids: seqIds('g'), drawRules: fakeDrawRules(), engine: new FakeEngine(time) });
  const { game } = await svc.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_MASTER', playerColor: 'WHITE', timeControl: { initialSec: 300, incrementSec: 3 } });
  await svc.commitMove({ gameId: game.gameId, uci: 'e2e4', clientMoveId: 's1' });
  await svc.onAppPause('BACKGROUNDED');
  await svc.onAppResume();
  await svc.commitMove({ gameId: game.gameId, uci: 'd2d4', clientMoveId: 's2' });
  if (opts.finishGame !== false) await svc.resign(game.gameId);
  if (opts.lockedWoodpecker) {
    await db.run("INSERT INTO woodpecker_sets (id, title, target_rating_min, target_rating_max) VALUES ('ws', 'Set', 1500, 1700)");
    for (let i = 0; i < 300; i++) {
      await db.run(`INSERT INTO puzzles (puzzle_id, fen, moves_uci, rating, rating_deviation, popularity, nb_plays, themes) VALUES (?, 'f', '["e2e4"]', 1600, 80, 90, 1000, '["fork"]')`, [`p${i}`]);
      await db.run('INSERT INTO woodpecker_set_puzzles (set_id, puzzle_id, position) VALUES (?, ?, ?)', ['ws', `p${i}`, i]);
    }
    await db.run("UPDATE woodpecker_sets SET locked_at = '2026-11-20T00:00:00.000Z', status = 'ACTIVE' WHERE id = 'ws'");
    await db.run("INSERT INTO woodpecker_cycles (id, set_id, cycle_number, target_duration_days, total_puzzles) VALUES ('wc1', 'ws', 1, 28, 300)");
  }
  return game.gameId;
}

/** Order-independent content checksum of one table. */
async function tableDigest(db: Db, table: string): Promise<string> {
  const rows = await db.all(`SELECT * FROM "${table}"`);
  const lines = rows.map((r) => JSON.stringify(r)).sort();
  return sha256Hex(new TextEncoder().encode(lines.join('\n')));
}

let instance = 0;
async function makeService(db: Db, secrets = new MemorySecretStore(), time = new FakeTime()) {
  // Distinct id prefix per instance (production uses UUIDs; restored audit rows must not collide).
  return new BackupService({ db, secretStore: secrets, time, ids: seqIds(`b${++instance}`), openBytes: (b) => openSqlJsDb(b) });
}

describe('BackupService', () => {
  it('round-trip: restored DB matches every table (row counts + checksums); token never included', async () => {
    const time = new FakeTime();
    const src = await freshDb();
    await seed(src, time, { lockedWoodpecker: true });
    const secrets = new MemorySecretStore();
    await secrets.set(LICHESS_TOKEN_KEY, TOKEN);
    const backup = await (await makeService(src, secrets, time)).exportBackup();

    expect(backup.manifest.schemaVersion).toBe(1);
    expect(backup.manifest.sha256).toBe(await sha256Hex(backup.bytes));
    expect(backup.manifest.tableCounts).toEqual(await tableCounts(src));
    expect(backup.manifest.tableCounts.game_moves).toBe(4);
    expect(backup.manifest.tableCounts.woodpecker_set_puzzles).toBe(300);
    expect(new TextDecoder('latin1').decode(backup.bytes)).not.toContain(TOKEN);

    const dst = await freshDb(); // "new phone"
    const result = await (await makeService(dst, secrets, time)).restoreBackup(backup.bytes, backup.manifest);
    const after = await tableCounts(dst);
    for (const [t, c] of Object.entries(backup.manifest.tableCounts)) {
      expect([t, after[t]]).toEqual([t, t === 'audit_log' ? c + 1 : c]);
      if (t !== 'audit_log') expect([t, await tableDigest(dst, t)]).toEqual([t, await tableDigest(src, t)]);
    }
    expect(result.tableCounts).toEqual(after);
    const audit = await dst.all<{ event: string }>('SELECT event FROM audit_log ORDER BY created_at, id');
    expect(audit.map((a) => a.event)).toEqual(['BACKUP_EXPORTED', 'BACKUP_RESTORED']);
    expect(await dst.get("SELECT locked_at FROM woodpecker_sets WHERE id = 'ws'")).toEqual({ locked_at: '2026-11-20T00:00:00.000Z' });
    expect(await tablesContaining(dst, TOKEN)).toEqual([]);
  });

  it('export REFUSES while a game is ACTIVE (backup-then-restore would be a takeback) and works after resigning', async () => {
    const time = new FakeTime();
    const src = await freshDb();
    const gameId = await seed(src, time, { finishGame: false });
    const svc = await makeService(src);
    await expect(svc.exportBackup()).rejects.toMatchObject({ code: 'ACTIVE_GAME_IN_PROGRESS', message: expect.stringMatching(/finish or resign the game first/i) });
    const rej = await src.all<{ event: string; detail: string }>("SELECT event, detail FROM audit_log WHERE event = 'BACKUP_EXPORT_REJECTED'");
    expect(rej).toHaveLength(1);
    expect(JSON.parse(rej[0]!.detail)).toMatchObject({ reason: 'ACTIVE_GAME_IN_PROGRESS', gameId });
    expect(await src.get("SELECT COUNT(*) AS c FROM audit_log WHERE event = 'BACKUP_EXPORTED'")).toEqual({ c: 0 });
    const games = new GameService({ db: src, time, ids: seqIds('r'), drawRules: fakeDrawRules(), engine: new FakeEngine(time) });
    await games.resign(gameId);
    const backup = await svc.exportBackup();
    const dst = await freshDb();
    const r = await (await makeService(dst)).restoreBackup(backup.bytes, backup.manifest);
    expect(r.restoredActiveGameId).toBeNull();
    expect(await tableDigest(dst, 'games')).toBe(await tableDigest(src, 'games'));
  });

  it('a legacy backup that still contains an ACTIVE game restores it exactly (new phone) and reports it', async () => {
    const time = new FakeTime();
    const src = await freshDb();
    const gameId = await seed(src, time, { finishGame: false });
    const bytes = await src.exportBytes(); // raw file, bypassing the export guard (pre-guard backup)
    const dst = await freshDb();
    const r = await (await makeService(dst)).restoreBackup(bytes);
    expect(r.restoredActiveGameId).toBe(gameId);
    expect(await tableDigest(dst, 'games')).toBe(await tableDigest(src, 'games'));
  });

  it('refuses to export when the token appears in any table', async () => {
    const db = await freshDb();
    const secrets = new MemorySecretStore();
    await secrets.set(LICHESS_TOKEN_KEY, TOKEN);
    await db.run('INSERT INTO audit_log (id, event, detail) VALUES (?, ?, ?)', ['a1', 'OOPS', JSON.stringify({ t: TOKEN })]);
    await expect((await makeService(db, secrets)).exportBackup()).rejects.toMatchObject({ code: 'TOKEN_IN_DATABASE' });
  });

  it('restore rejects a wrong schema version and writes an audit_log row', async () => {
    const src = await freshDb();
    await src.exec('PRAGMA user_version = 99');
    const bytes = await src.exportBytes();
    const dst = await freshDb();
    const before = await tableCounts(dst);
    await expect((await makeService(dst)).restoreBackup(bytes)).rejects.toMatchObject({ code: 'SCHEMA_VERSION_MISMATCH' });
    const rows = await dst.all<{ event: string; detail: string }>('SELECT event, detail FROM audit_log');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.event).toBe('BACKUP_RESTORE_REJECTED');
    expect(JSON.parse(rows[0]!.detail)).toMatchObject({ reason: 'SCHEMA_VERSION_MISMATCH', found: 99, expected: 1 });
    expect({ ...(await tableCounts(dst)), audit_log: 0 }).toEqual(before);
  });

  it('restore rejects a damaged file (checksum) and garbage bytes', async () => {
    const src = await freshDb();
    const backup = await (await makeService(src)).exportBackup();
    const dst = await freshDb();
    const svc = await makeService(dst);
    await expect(svc.restoreBackup(backup.bytes, { ...backup.manifest, sha256: '0'.repeat(64) })).rejects.toMatchObject({ code: 'BACKUP_CHECKSUM_MISMATCH' });
    await expect(svc.restoreBackup(new TextEncoder().encode('definitely not sqlite'))).rejects.toMatchObject({ code: 'BACKUP_INVALID' });
  });

  it('restore refuses while a game is ACTIVE on this phone (no restore-as-takeback)', async () => {
    const time = new FakeTime();
    const src = await freshDb();
    await seed(src, time);
    const backup = await (await makeService(src)).exportBackup();
    const dst = await freshDb();
    await seed(dst, new FakeTime(), { finishGame: false });
    await expect((await makeService(dst)).restoreBackup(backup.bytes)).rejects.toMatchObject({ code: 'ACTIVE_GAME_IN_PROGRESS' });
  });

  it('deleteAllData empties every table (incl. an active game and a locked Woodpecker set) and removes the token', async () => {
    const db = await freshDb();
    await seed(db, new FakeTime(), { finishGame: false, lockedWoodpecker: true });
    const secrets = new MemorySecretStore();
    await secrets.set(LICHESS_TOKEN_KEY, TOKEN);
    await secrets.set('other_key', 'kept');
    await (await makeService(db, new MemorySecretStore())).deleteAllData(secrets);
    const counts = await tableCounts(db);
    expect(Object.values(counts).every((c) => c === 0)).toBe(true);
    expect(await secrets.get(LICHESS_TOKEN_KEY)).toBeNull();
    expect(await secrets.get('other_key')).toBe('kept');
    // Database is still usable afterwards.
    const svc = new GameService({ db, time: new FakeTime(), ids: seqIds('z'), drawRules: fakeDrawRules(), engine: new FakeEngine() });
    await expect(svc.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_MASTER', playerColor: 'WHITE', timeControl: { initialSec: 60, incrementSec: 0 } })).resolves.toBeTruthy();
  });
});
