// Backup / restore / delete-all (FR-DATA-01, FR-DATA-03, Invariant 4, NFR-PRIVACY).
// The Lichess token lives only in SecretStore; exportBackup refuses to produce a file that contains it.
import { Chess, isNormal, parseUci } from 'chessops';
import { normalizeMove } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { SCHEMA_VERSION, migrate } from '../data/migrate';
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
/**
 * `bytes` is the file to save/share: a self-describing container (magic + manifest JSON + SQLite bytes), so the
 * checksum travels with the file and is verified on every restore. `dbBytes` is the bare SQLite file inside it.
 */
export interface BackupFile { bytes: Uint8Array; dbBytes: Uint8Array; manifest: BackupManifest; }

export type BackupErrorCode =
  | 'TOKEN_IN_DATABASE' | 'SCHEMA_VERSION_MISMATCH' | 'BACKUP_INVALID' | 'BACKUP_CHECKSUM_MISMATCH' | 'BACKUP_CHECKSUM_MISSING'
  | 'ACTIVE_GAME_IN_PROGRESS' | 'ACTIVE_GAME_IN_BACKUP' | 'BACKUP_INCONSISTENT';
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

/** `restoredActiveGameId` is always null: a backup holding an ACTIVE game is rejected (kept for API compatibility). */
export interface RestoreResult { schemaVersion: number; tableCounts: Record<string, number>; restoredActiveGameId: string | null; }

export interface DeleteAllOptions {
  /**
   * The player confirmed that an ACTIVE game is resigned (recorded as a loss) before everything is erased.
   * Without it, deleteAllData refuses while a game is ACTIVE: delete-all must not be an escape from a live game.
   */
  resignActiveGame?: boolean;
}

// ------------------------------------------------------------------------------------------ file container
const MAGIC = new TextEncoder().encode('GFBAK1\n');
const SQLITE_MAGIC = new TextEncoder().encode('SQLite format 3\0');
const startsWith = (b: Uint8Array, m: Uint8Array) => b.length >= m.length && m.every((x, i) => b[i] === x);

export function packBackup(manifest: BackupManifest, dbBytes: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(manifest));
  const out = new Uint8Array(MAGIC.length + 4 + head.length + dbBytes.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(MAGIC.length, head.length);
  out.set(head, MAGIC.length + 4);
  out.set(dbBytes, MAGIC.length + 4 + head.length);
  return out;
}

/** Splits a container; null when `bytes` is not one (or its header is malformed). */
export function unpackBackup(bytes: Uint8Array): { manifest: BackupManifest; dbBytes: Uint8Array } | null {
  if (!startsWith(bytes, MAGIC) || bytes.length < MAGIC.length + 4) return null;
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(MAGIC.length);
  const start = MAGIC.length + 4;
  if (len === 0 || start + len > bytes.length) return null;
  try {
    const m = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + len))) as BackupManifest;
    if (!m || typeof m.sha256 !== 'string' || typeof m.schemaVersion !== 'number' || typeof m.tableCounts !== 'object' || m.tableCounts === null) return null;
    return { manifest: m, dbBytes: bytes.subarray(start + len) };
  } catch { return null; }
}

// ------------------------------------------------------------------------------------------ FEN / move consistency
interface MoveRow { game_id: string; ply: number; side: string; fen_before: string; fen_after: string; uci: string; }

function positionOf(fen: string): Chess | null {
  const setup = parseFen(fen);
  if (setup.isErr) return null;
  const pos = Chess.fromSetup(setup.value);
  return pos.isErr ? null : pos.value;
}

/** Replays one game's moves; returns a problem description or null. Exported for tests. */
export function checkGameMoves(startingFen: string, currentFen: string, moves: MoveRow[]): string | null {
  if (moves.length === 0) return null;
  let prevAfter: string | null = null;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    if (m.ply !== i + 1) return `ply ${m.ply} found where ${i + 1} expected`;
    const pos = positionOf(m.fen_before);
    if (!pos) return `ply ${m.ply}: invalid fen_before`;
    if (i === 0) {
      const start = positionOf(startingFen);
      if (!start || makeFen(start.toSetup()) !== makeFen(pos.toSetup())) return 'first move does not start from starting_fen';
    } else if (m.fen_before !== prevAfter) return `ply ${m.ply}: fen_before does not follow the previous move`;
    if ((pos.turn === 'white' ? 'WHITE' : 'BLACK') !== m.side) return `ply ${m.ply}: wrong side`;
    const parsed = parseUci(String(m.uci).trim());
    if (!parsed || !isNormal(parsed)) return `ply ${m.ply}: unreadable move`;
    const move = normalizeMove(pos, parsed);
    if (!pos.isLegal(move)) return `ply ${m.ply}: illegal move ${m.uci}`;
    pos.play(move);
    if (makeFen(pos.toSetup()) !== m.fen_after) return `ply ${m.ply}: fen_after does not match the move`;
    prevAfter = m.fen_after;
  }
  if (currentFen !== prevAfter) return 'current_fen is not the last move\'s position';
  return null;
}

async function firstInconsistentGame(src: Db): Promise<{ gameId: string; problem: string } | null> {
  const games = await src.all<{ id: string; starting_fen: string; current_fen: string }>('SELECT id, starting_fen, current_fen FROM games');
  for (const g of games) {
    const moves = await src.all<MoveRow>(
      'SELECT game_id, ply, side, fen_before, fen_after, uci FROM game_moves WHERE game_id = ? ORDER BY ply', [g.id]);
    const problem = checkGameMoves(String(g.starting_fen), String(g.current_fen), moves);
    if (problem) return { gameId: g.id, problem };
  }
  return null;
}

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
  // Migration 005 forbids deleting a locked Woodpecker set row by row. The whole-database wipe is the one allowed exit, so the
  // guard is dropped and put back (same SQL, read from sqlite_master) inside the caller's transaction: a failure rolls both back.
  const guards = await db.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_wp_no_delete_locked_set'");
  for (const g of guards) await db.exec(`DROP TRIGGER ${q(g.name)}`);
  for (const t of tables) await db.run(`DELETE FROM ${q(t)}`);
  for (const g of guards) await db.exec(g.sql);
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
    return { bytes: packBackup(manifest, bytes), dbBytes: bytes, manifest };
  }

  /**
   * Replaces all data with the backup's. Zero-takeback (Invariant 2) makes a restore a possible takeback, so it:
   *  - always verifies the manifest checksum (embedded in the file; a bare SQLite file needs `manifest` passed in),
   *  - rejects a backup that contains an ACTIVE game, and refuses while a game is ACTIVE on this phone,
   *  - re-checks every game: contiguous plies, legal moves, fen chain, current_fen = last fen_after,
   *  - validates PRAGMA user_version, table set, table counts, integrity and FK consistency; writes audit_log.
   * Note: the checksum catches damage, not a deliberately re-signed forgery; the consistency check and the
   * ACTIVE-game rule are what stop a doctored file from rewinding a game.
   */
  async restoreBackup(fileBytes: Uint8Array, manifestArg?: BackupManifest): Promise<RestoreResult> {
    const packed = unpackBackup(fileBytes);
    if (!packed && !startsWith(fileBytes, SQLITE_MAGIC)) {
      await this.reject('BACKUP_INVALID', { reason: 'not a backup file' });
      throw new BackupError('BACKUP_INVALID', 'Not a Chess Instinct backup file');
    }
    const manifest = manifestArg ?? packed?.manifest;
    if (!manifest) {
      await this.reject('BACKUP_CHECKSUM_MISSING', {});
      throw new BackupError('BACKUP_CHECKSUM_MISSING', 'Backup has no checksum manifest; refusing to restore an unverifiable file');
    }
    const bytes = packed ? packed.dbBytes : fileBytes;
    const sha = await sha256Hex(bytes);
    if (manifest.sha256 !== sha || (packed && manifestArg && manifestArg.sha256 !== packed.manifest.sha256)) {
      await this.reject('BACKUP_CHECKSUM_MISMATCH', { expected: manifest.sha256, actual: sha });
      throw new BackupError('BACKUP_CHECKSUM_MISMATCH', 'Backup file is damaged (checksum mismatch)');
    }
    let src: Db;
    try { src = await this.openBytes(bytes); } catch (e) {
      await this.reject('BACKUP_INVALID', { error: e instanceof Error ? e.message : String(e) });
      throw new BackupError('BACKUP_INVALID', 'Not a Chess Instinct backup file');
    }
    try {
      let found: number;
      try { found = await userVersion(src); } catch (e) {
        await this.reject('BACKUP_INVALID', { error: e instanceof Error ? e.message : String(e) });
        throw new BackupError('BACKUP_INVALID', 'Not a Chess Instinct backup file');
      }
      const live = await userVersion(this.db);
      // An older backup is not refused: it is upgraded in this temporary copy (never in the live database), so a file made
      // by an earlier version can still be restored and a bad file cannot touch the data already on the phone.
      if (found < SCHEMA_VERSION) {
        await migrate(src);
        found = await userVersion(src);
      }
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
      if (manifest.schemaVersion !== found) {
        await this.reject('BACKUP_INVALID', { reason: 'manifest schemaVersion differs', manifest: manifest.schemaVersion, found });
        throw new BackupError('BACKUP_INVALID', 'Backup manifest does not match its content');
      }
      const counts = await tableCounts(src);
      if (JSON.stringify(Object.entries(counts).sort()) !== JSON.stringify(Object.entries(manifest.tableCounts).sort())) {
        await this.reject('BACKUP_INVALID', { reason: 'table counts differ from manifest' });
        throw new BackupError('BACKUP_INVALID', 'Backup content does not match its manifest');
      }
      const activeInBackup = await src.get<{ id: string }>("SELECT id FROM games WHERE status = 'ACTIVE'");
      if (activeInBackup) {
        await this.reject('ACTIVE_GAME_IN_BACKUP', { gameId: activeInBackup.id });
        throw new BackupError('ACTIVE_GAME_IN_BACKUP', 'This backup contains a game that was still in progress; restoring it would be a takeback');
      }
      const bad = await firstInconsistentGame(src);
      if (bad) {
        await this.reject('BACKUP_INCONSISTENT', bad);
        throw new BackupError('BACKUP_INCONSISTENT', `Backup failed the game consistency check (game ${bad.gameId}: ${bad.problem})`);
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

      await this.db.transaction(async () => {
        await wipeAllTables(this.db, liveTables);
        await this.copyAll(src, liveTables);
        const now = this.time.nowIso();
        await this.audit.insert(this.ids.newId(), 'BACKUP_RESTORED', {
          schemaVersion: found, sha256: sha, sourceCreatedAt: manifest.createdAt ?? null,
        }, now);
      });
      return { schemaVersion: found, tableCounts: await tableCounts(this.db), restoredActiveGameId: null };
    } finally {
      await src.close();
    }
  }

  /**
   * FR-DATA-03: empties every table, vacuums the file, and erases the Lichess token from SecretStore.
   * Delete-all must not be an escape hatch from a live game (Invariant 2): while a game is ACTIVE it throws
   * ACTIVE_GAME_IN_PROGRESS unless `opts.resignActiveGame` is set (the UI asks the player to confirm), in which
   * case the game is first completed as a resignation (a loss for the player), clocks frozen, in the same transaction.
   * Note: shipped content tables (puzzles, content_items, tablebase_verified) are emptied too.
   */
  async deleteAllData(secretStore: SecretStore = this.secretStore, opts: DeleteAllOptions = {}): Promise<void> {
    const tables = await listTables(this.db);
    await this.db.transaction(async () => {
      const active = await this.db.get<{ id: string; player_color: string }>("SELECT id, player_color FROM games WHERE status = 'ACTIVE'");
      if (active) {
        if (!opts.resignActiveGame) {
          throw new BackupError('ACTIVE_GAME_IN_PROGRESS', 'Resign the game in progress first: delete-all is not allowed to end a live game silently');
        }
        const now = this.time.nowIso();
        const result = active.player_color === 'WHITE' ? '0-1' : '1-0';
        await this.db.run(
          `UPDATE games SET status = 'COMPLETED', result = ?, termination_reason = 'RESIGNATION', completed_at = ?, clock_running_since = NULL
           WHERE id = ? AND status = 'ACTIVE'`, [result, now, active.id]);
        await this.audit.insert(this.ids.newId(), 'GAME_RESIGNED_FOR_DELETE_ALL', { gameId: active.id, result }, now);
      }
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
