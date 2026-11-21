import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { migrate } from '../../src/data/migrate';
import type { Db } from '../../src/shared/platform';

const schema = readFileSync(fileURLToPath(new URL('../../src/data/migrations/001_initial.sql', import.meta.url)), 'utf8');
/** Fresh in-memory DB with the full schema applied. */
export async function freshDb(): Promise<Db> {
  const db = await openSqlJsDb();
  await migrate(db, { 1: schema });
  return db;
}
