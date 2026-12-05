import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { migrate } from '../../src/data/migrate';
import type { Db } from '../../src/shared/platform';

const read = (f: string) => readFileSync(fileURLToPath(new URL(`../../src/data/migrations/${f}`, import.meta.url)), 'utf8');
const schema = read('001_initial.sql');
const guards = read('002_zero_takeback_guards.sql');
const bridgeCap = read('003_bridge_cap_end.sql');
const replaceGuards = read('004_replace_guards.sql');
const wpSetGuard = read('005_woodpecker_set_delete_guard.sql');
const insertGuards = read('006_insert_guards_no_pragma.sql');
/** Fresh in-memory DB with the full schema applied. */
export async function freshDb(): Promise<Db> {
  const db = await openSqlJsDb();
  await migrate(db, { 1: schema, 2: guards, 3: bridgeCap, 4: replaceGuards, 5: wpSetGuard, 6: insertGuards });
  return db;
}

/** A DB at user_version 1 only (before the zero-takeback guards): for migration tests. */
export async function dbAtVersion1(): Promise<Db> {
  const db = await openSqlJsDb();
  await db.exec(schema);
  return db;
}
export const migrationSql = { v1: schema, v2: guards, v3: bridgeCap, v4: replaceGuards, v5: wpSetGuard, v6: insertGuards };
