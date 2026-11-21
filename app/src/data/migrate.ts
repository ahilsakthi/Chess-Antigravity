import type { Db } from '../shared/platform';
import schemaV1 from './migrations/001_initial.sql?raw';

export const SCHEMA_VERSION = 1;
const MIGRATIONS: Record<number, string> = { 1: schemaV1 };

/** Applies pending migrations using PRAGMA user_version. */
export async function migrate(db: Db, sources: Record<number, string> = MIGRATIONS): Promise<number> {
  const row = await db.get<{ user_version: number }>('PRAGMA user_version');
  let v = row?.user_version ?? 0;
  while (v < SCHEMA_VERSION) {
    const next = v + 1;
    const sql = sources[next];
    if (!sql) throw new Error(`Missing migration ${next}`);
    await db.exec(sql);
    await db.exec(`PRAGMA user_version = ${next}`);
    v = next;
  }
  return v;
}
