import type { Db } from '../shared/platform';
import schemaV1 from './migrations/001_initial.sql?raw';
import schemaV2 from './migrations/002_zero_takeback_guards.sql?raw';
import schemaV3 from './migrations/003_bridge_cap_end.sql?raw';
import schemaV4 from './migrations/004_replace_guards.sql?raw';
import schemaV5 from './migrations/005_woodpecker_set_delete_guard.sql?raw';
import schemaV6 from './migrations/006_insert_guards_no_pragma.sql?raw';

export const SCHEMA_VERSION = 6;
const MIGRATIONS: Record<number, string> = { 1: schemaV1, 2: schemaV2, 3: schemaV3, 4: schemaV4, 5: schemaV5, 6: schemaV6 };

/**
 * Applies pending migrations using PRAGMA user_version. `overrides` replace bundled migration texts by number
 * (the bundled ones are used for any number not overridden), so a test can pass only what it needs.
 */
export async function migrate(db: Db, overrides: Record<number, string> = {}): Promise<number> {
  const sources = { ...MIGRATIONS, ...overrides };
  const row = await db.get<{ user_version: number }>('PRAGMA user_version');
  let v = row?.user_version ?? 0;
  while (v < SCHEMA_VERSION) {
    const next = v + 1;
    const sql = sources[next];
    if (!sql) throw new Error(`Missing migration ${next}`);
    // One transaction per step: a crash mid-migration leaves user_version (and the schema) untouched.
    await db.transaction(async () => {
      await db.exec(sql);
      await db.exec(`PRAGMA user_version = ${next}`);
    });
    v = next;
  }
  return v;
}
