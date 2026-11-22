// Backup / restore / delete-all (FR-DATA-01, FR-DATA-03, Invariant 4, NFR-PRIVACY).
// The Lichess token lives only in SecretStore; exportBackup refuses to produce a file that contains it.
import { SCHEMA_VERSION } from '../data/migrate';
import { AuditLogRepo } from '../data/repositories/auditLogRepo';
import type { Db, IdSource, SecretStore, TimeSource } from '../shared/platform';

/** SecretStore key of the Lichess OAuth token (Android Keystore-backed in production). */
export const LICHESS_TOKEN_KEY = 'lichess_token';

export interface BackupManifest {
  schemaVersion: number;
  createdAt: string;
  tableCounts: Record<string, number>;
  /** Lower-case hex SHA-256 of `bytes`. */
  sha256: string;
}
export interface BackupFile { bytes: Uint8Array; manifest: BackupManifest; }

export type BackupErrorCode =
  | 'TOKEN_IN_DATABASE' | 'SCHEMA_VERSION_MISMATCH' | 'BACKUP_INVALID' | 'BACKUP_CHECKSUM_MISMATCH' | 'ACTIVE_GAME_IN_PROGRESS';
export class BackupError extends Error {
  constructor(readonly code: BackupErrorCode, message: string) { super(message); this.name = 'BackupError'; }
}

export interface BackupServiceDeps {
  db: Db;
  secretStore: SecretStore;
  time: TimeSource;
  ids: IdSource;
  /**
   * Opens a backup file's bytes as a separate, temporary Db (tests: openSqlJsDb(bytes)).
   * Production needs a device implementation (see hand-off notes).
   */
  openBytes: (bytes: Uint8Array) => Promise<Db>;
}

export interface RestoreResult { schemaVersion: number; tableCounts: Record<string, number>; restoredActiveGameId: string | null; }

// ------------------------------------------------------------------------------------------ helpers
export async function listTables(db: Db): Promise<string[]> {
  // sqlite_master rowid order = creation order = FK dependency order for 001_initial.sql.
  const rows = await db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid");
  return rows.map((r) => String(r.name));
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

export async function tableCounts(db: Db): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of await listTables(db)) {
    const r = await db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM ${q(t)}`);
    out[t] = Number(r?.c ?? 0);
  }
  return out;
}

async function columnsOf(db: Db, table: string): Promise<Array<{ name: string; type: string }>> {
  const rows = await db.all<{ name: string; type: string }>(`PRAGMA table_info(${q(table)})`);
  return rows.map((r) => ({ name: String(r.name), type: String(r.type ?? '') }));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesContain(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  const first = needle[0]!;
  let i = haystack.indexOf(first);
  while (i !== -1 && i <= haystack.length - needle.length) {
    let ok = true;
    for (let j = 1; j < needle.length; j++) if (haystack[i + j] !== needle[j]) { ok = false; break; }
    if (ok) return true;
    i = haystack.indexOf(first, i + 1);
  }
  return false;
}

/** Tables (by name) that contain `secret` in any column, using SQL instr() on every column cast to TEXT. */
export async function tablesContaining(db: Db, secret: string): Promise<string[]> {
  if (!secret) return [];
  const hits: string[] = [];
  for (const t of await listTables(db)) {
    const cols = await columnsOf(db, t);
    if (cols.length === 0) continue;
    const where = cols.map((c) => `instr(CAST(${q(c.name)} AS TEXT), ?) > 0`).join(' OR ');
    const r = await db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM ${q(t)} WHERE ${where}`, cols.map(() => secret));
    if (Number(r?.c ?? 0) > 0) hits.push(t);
  }
  return hits;
}

async function userVersion(db: Db): Promise<number> {
  const r = await db.get<{ user_version: number }>('PRAGMA user_version');
  return Number(r?.user_version ?? 0);
}

/**
 * Deletes every row of every table inside the caller's transaction. Parents are deleted first so
 * ON DELETE CASCADE removes children (deleting children of a locked Woodpecker set directly is blocked
 * by trg_wp_no_delete_locked); FK checks are deferred to COMMIT.
 */
async function wipeAllTables(db: Db, tables: string[]): Promise<void> {
  await db.exec('PRAGMA defer_foreign_keys = ON');
  for (const t of tables) await db.run(`DELETE FROM ${q(t)}`);
}

// ------------------------------------------------------------------------------------------ service
export class BackupService {
  private readonly db: Db;
  private readonly secretStore: SecretStore;
  private readonly time: TimeSource;
  private readonly ids: IdSource;
  private readonly openBytes: (bytes: Uint8Array) => Promise<Db>;
  private readonly audit: AuditLogRepo;

  constructor(deps: BackupServiceDeps) {
    this.db = deps.db;
    this.secretStore = deps.secretStore;
    this.time = deps.time;
    this.ids = deps.ids;
    this.openBytes = deps.openBytes;
    this.audit = new AuditLogRepo(deps.db);
  }

  /**
   * Whole-database backup. Throws TOKEN_IN_DATABASE if the Lichess token appears anywhere in the file, and
   * ACTIVE_GAME_IN_PROGRESS while a game is ACTIVE: a mid-game backup restored later would be a takeback
   * (Invariant 2), so the only way to get a backup is to finish or resign first.
   */
  async exportBackup(): Promise<BackupFile> {
    const active = await this.db.get<{ id: string }>("SELECT id FROM games WHERE status = 'ACTIVE'");
    if (active) {
      try {
        await this.audit.insert(this.ids.newId(), 'BACKUP_EXPORT_REJECTED', { reason: 'ACTIVE_GAME_IN_PROGRESS', gameId: active.id }, this.time.nowIso());
      } catch { /* never mask the real error */ }
      throw new BackupError('ACTIVE_GAME_IN_PROGRESS', 'Finish or resign the game first: backups are not allowed while a game is in progress');
    }
    const token = await this.secretStore.get(LICHESS_TOKEN_KEY);
    if (token) {
      const hits = await tablesContaining(this.db, token);
      if (hits.length) throw new BackupError('TOKEN_IN_DATABASE', `Refusing to back up: the Lichess token was found in ${hits.join(', ')}`);
    }
    const createdAt = this.time.nowIso();
    await this.audit.insert(this.ids.newId(), 'BACKUP_EXPORTED', { createdAt }, createdAt);
    const bytes = await this.db.exportBytes();
    // Also scan the raw file (covers free pages / leftovers that SQL cannot see).
    if (token && bytesContain(bytes, new TextEncoder().encode(token)))
      throw new BackupError('TOKEN_IN_DATABASE', 'Refusing to back up: the Lichess token was found in the database file');
    const manifest: BackupManifest = {
      schemaVersion: await userVersion(this.db), createdAt, tableCounts: await tableCounts(this.db), sha256: await sha256Hex(bytes),
    };
    return { bytes, manifest };
  }

  /**
   * Replaces all data with the backup's. Validates checksum (if a manifest is given), PRAGMA user_version,
   * table set, integrity and FK consistency; refuses while a game is ACTIVE; writes audit_log.
   */
  async restoreBackup(bytes: Uint8Array, manifest?: BackupManifest): Promise<RestoreResult> {
    const sha = await sha256Hex(bytes);
    if (manifest && manifest.sha256 !== sha) {
      await this.reject('BACKUP_CHECKSUM_MISMATCH', { expected: manifest.sha256, actual: sha });
      throw new BackupError('BACKUP_CHECKSUM_MISMATCH', 'Backup file is damaged (checksum mismatch)');
    }
    let src: Db;
    try { src = await this.openBytes(bytes); } catch (e) {
      await this.reject('BACKUP_INVALID', { error: e instanceof Error ? e.message : String(e) });
      throw new BackupError('BACKUP_INVALID', 'Not a Grandmaster Forge backup file');
    }
    try {
      let found: number;
      try { found = await userVersion(src); } catch (e) {
        await this.reject('BACKUP_INVALID', { error: e instanceof Error ? e.message : String(e) });
        throw new BackupError('BACKUP_INVALID', 'Not a Grandmaster Forge backup file');
      }
      const live = await userVersion(this.db);
      if (found !== SCHEMA_VERSION || live !== SCHEMA_VERSION) {
        await this.reject('SCHEMA_VERSION_MISMATCH', { found, expected: SCHEMA_VERSION, live });
        throw new BackupError('SCHEMA_VERSION_MISMATCH', `Backup schema version ${found} does not match app schema version ${SCHEMA_VERSION}`);
      }
      const liveTables = await listTables(this.db);
      const srcTables = await listTables(src);
      if (liveTables.join('|') !== srcTables.join('|')) {
        await this.reject('BACKUP_INVALID', { reason: 'table set differs', srcTables });
        throw new BackupError('BACKUP_INVALID', 'Backup tables do not match this app version');
      }
      const integrity = await src.all<Record<string, unknown>>('PRAGMA integrity_check');
      const fkProblems = await src.all('PRAGMA foreign_key_check');
      if (String(Object.values(integrity[0] ?? {})[0]) !== 'ok' || fkProblems.length > 0) {
        await this.reject('BACKUP_INVALID', { reason: 'integrity check failed', fkProblems: fkProblems.length });
        throw new BackupError('BACKUP_INVALID', 'Backup file failed the integrity check');
      }
      const token = await this.secretStore.get(LICHESS_TOKEN_KEY);
      if (token && (await tablesContaining(src, token)).length) {
        await this.reject('TOKEN_IN_DATABASE', {});
        throw new BackupError('TOKEN_IN_DATABASE', 'Backup contains the Lichess token; refusing to restore it');
      }
      const active = await this.db.get<{ id: string }>("SELECT id FROM games WHERE status = 'ACTIVE'");
      if (active) {
        await this.reject('ACTIVE_GAME_IN_PROGRESS', { gameId: active.id });
        throw new BackupError('ACTIVE_GAME_IN_PROGRESS', 'Finish or resign the active game before restoring a backup');
      }

      const restoredActive = await src.get<{ id: string }>("SELECT id FROM games WHERE status = 'ACTIVE'");
      await this.db.transaction(async () => {
        await wipeAllTables(this.db, liveTables);
        await this.copyAll(src, liveTables);
        const now = this.time.nowIso();
        await this.audit.insert(this.ids.newId(), 'BACKUP_RESTORED', {
          schemaVersion: found, sha256: sha, sourceCreatedAt: manifest?.createdAt ?? null,
          restoredActiveGameId: restoredActive?.id ?? null,
        }, now);
      });
      return { schemaVersion: found, tableCounts: await tableCounts(this.db), restoredActiveGameId: restoredActive?.id ?? null };
    } finally {
      await src.close();
    }
  }

  /**
   * FR-DATA-03: empties every table (an ACTIVE game is first marked ABORTED_SYSTEM so the zero-takeback
   * delete trigger allows it), vacuums the file, and erases the Lichess token from SecretStore.
   * Note: shipped content tables (puzzles, content_items, tablebase_verified) are emptied too.
   */
  async deleteAllData(secretStore: SecretStore = this.secretStore): Promise<void> {
    const tables = await listTables(this.db);
    await this.db.transaction(async () => {
      await this.db.run(
        "UPDATE games SET status = 'ABORTED_SYSTEM', termination_reason = 'DATA_DELETED', clock_running_since = NULL WHERE status = 'ACTIVE'");
      await wipeAllTables(this.db, tables);
    });
    await this.db.exec('VACUUM'); // drop deleted pages from the file
    await secretStore.remove(LICHESS_TOKEN_KEY);
  }

  // ---------------------------------------------------------------- internals

  private async reject(reason: string, detail: Record<string, unknown>): Promise<void> {
    try {
      await this.audit.insert(this.ids.newId(), 'BACKUP_RESTORE_REJECTED', { reason, ...detail }, this.time.nowIso());
    } catch { /* never mask the real error */ }
  }

  /**
   * Copies rows table by table in creation order. Woodpecker lock triggers forbid inserting a locked set or
   * adding puzzles to one, so sets are inserted unlocked and their original locked_at is re-applied after
   * their puzzle lists are copied (before woodpecker_cycles, which require a locked set).
   */
  private async copyAll(src: Db, tables: string[]): Promise<void> {
    const pendingLocks: Array<{ id: unknown; lockedAt: unknown }> = [];
    for (const t of tables) {
      const cols = (await columnsOf(src, t)).map((c) => c.name);
      if (cols.length === 0) continue;
      const rows = await src.all<Record<string, unknown>>(`SELECT * FROM ${q(t)}`);
      if (t === 'woodpecker_sets') {
        for (const r of rows) if (r.locked_at !== null && r.locked_at !== undefined) pendingLocks.push({ id: r.id, lockedAt: r.locked_at });
      }
      const chunk = Math.max(1, Math.floor(900 / cols.length));
      const colList = cols.map(q).join(', ');
      const one = `(${cols.map(() => '?').join(', ')})`;
      for (let i = 0; i < rows.length; i += chunk) {
        const slice = rows.slice(i, i + chunk);
        const params: unknown[] = [];
        for (const r of slice) for (const c of cols) params.push(t === 'woodpecker_sets' && c === 'locked_at' ? null : (r[c] ?? null));
        await this.db.run(`INSERT INTO ${q(t)} (${colList}) VALUES ${slice.map(() => one).join(', ')}`, params);
      }
      if (t === 'woodpecker_set_puzzles') {
        for (const l of pendingLocks) await this.db.run('UPDATE woodpecker_sets SET locked_at = ? WHERE id = ?', [l.lockedAt, l.id]);
        pendingLocks.length = 0;
      }
    }
    for (const l of pendingLocks) await this.db.run('UPDATE woodpecker_sets SET locked_at = ? WHERE id = ?', [l.lockedAt, l.id]);
  }
}
