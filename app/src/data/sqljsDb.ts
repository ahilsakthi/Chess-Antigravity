// sql.js adapter implementing Db — used by tests, tools (Node) and, on the device, to open backup bytes for restore
// (BackupService.openBytes). The live production database uses capacitorDb.ts.
import initSqlJs, { type Database, type SqlJsConfig } from 'sql.js';
import type { Db } from '../shared/platform';

/** `config.locateFile` points the browser build at its bundled .wasm (see integration/nativeBootstrap.ts). */
export async function openSqlJsDb(bytes?: Uint8Array, config?: Partial<SqlJsConfig>): Promise<Db> {
  const SQL = await initSqlJs(config as SqlJsConfig | undefined);
  const db: Database = bytes ? new SQL.Database(bytes) : new SQL.Database();
  db.exec('PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;'); // recursive_triggers: REPLACE must fire the zero-takeback DELETE triggers
  const rt = db.exec('PRAGMA recursive_triggers;')[0]?.values[0]?.[0];
  if (Number(rt) !== 1) { db.close(); throw new Error('sqljsDb: PRAGMA recursive_triggers could not be enabled'); }
  let depth = 0;
  const api: Db = {
    async exec(sql) { db.exec(sql); },
    async run(sql, params = []) { db.run(sql, params as never); return { changes: db.getRowsModified() }; },
    async all<T>(sql: string, params: unknown[] = []) {
      const st = db.prepare(sql); st.bind(params as never);
      const rows: T[] = []; while (st.step()) rows.push(st.getAsObject() as T); st.free(); return rows;
    },
    async get<T>(sql: string, params: unknown[] = []) { return (await api.all<T>(sql, params))[0]; },
    async transaction<T>(fn: () => Promise<T>) {
      if (depth > 0) return fn();
      depth++; db.exec('BEGIN');
      try { const r = await fn(); db.exec('COMMIT'); return r; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      finally { depth--; }
    },
    async exportBytes() { return db.export(); },
    async close() { db.close(); },
  };
  return api;
}
