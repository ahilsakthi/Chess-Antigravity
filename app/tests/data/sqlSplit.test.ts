// The Android SQLite plugin re-splits every execute() string with its own naive splitter, which produces empty
// statements (-> "Execute: not an error (code 0)" at app start). splitSqlStatements sends one clean statement per call.
import { splitSqlStatements } from '../../src/data/sqlSplit';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { migrate, SCHEMA_VERSION } from '../../src/data/migrate';
import m1 from '../../src/data/migrations/001_initial.sql?raw';
import m2 from '../../src/data/migrations/002_zero_takeback_guards.sql?raw';
import m3 from '../../src/data/migrations/003_bridge_cap_end.sql?raw';
import m4 from '../../src/data/migrations/004_replace_guards.sql?raw';
import m5 from '../../src/data/migrations/005_woodpecker_set_delete_guard.sql?raw';
import m6 from '../../src/data/migrations/006_insert_guards_no_pragma.sql?raw';

// Faithful port of the plugin's UtilsSQLite.getStatementsArray (what execute() does to its input).
function pluginSplit(sql: string): string[] {
  let arr = sql.replace(/end;/g, 'END;').split(';\n').map((x) => x.trim());
  while (arr.includes('END')) { const i = arr.indexOf('END'); arr[i - 1] = `${arr[i - 1] ?? ''}; END`; arr.splice(i, 1); }
  arr = arr.map((piece) => piece.split('\n').map((l) => { const i = l.trim().indexOf('--'); return (i > -1 ? l.trim().slice(0, i) : l.trim()); }).filter(Boolean).join(' '));
  if (arr.length && (arr[arr.length - 1] ?? '').trim() === '') arr.pop();
  return arr;
}

describe('splitSqlStatements', () => {
  it('splits plain statements and drops empties and comments', () => {
    expect(splitSqlStatements('-- hi\nCREATE TABLE a (x);\n\n;\n/* c; */ INSERT INTO a VALUES (1);')).toEqual(['CREATE TABLE a (x)', 'INSERT INTO a VALUES (1)']);
  });
  it('keeps semicolons, -- and end; inside string literals', () => {
    expect(splitSqlStatements("INSERT INTO a VALUES ('x; -- y end;');SELECT 'it''s;'")).toEqual(["INSERT INTO a VALUES ('x; -- y end;')", "SELECT 'it''s;'"]);
  });
  it('keeps a trigger body as one statement', () => {
    const t = 'CREATE TRIGGER g BEFORE DELETE ON a BEGIN SELECT RAISE(ABORT,\'no\'); SELECT 1; END;\nSELECT 2;';
    const out = splitSqlStatements(t);
    expect(out).toHaveLength(2);
    expect(out[0]!.startsWith('CREATE TRIGGER g')).toBe(true);
    expect(out[0]!.endsWith('END')).toBe(true);
  });
  it('throws on an unterminated quote or trigger', () => {
    expect(() => splitSqlStatements("SELECT 'a")).toThrow();
    expect(() => splitSqlStatements('CREATE TRIGGER g BEFORE DELETE ON a BEGIN SELECT 1;')).toThrow();
  });
  it('every migration statement is non-empty and survives the plugin splitter as exactly one non-empty piece', () => {
    for (const [n, sql] of [m1, m2, m3, m4, m5, m6].entries()) {
      const stmts = splitSqlStatements(sql);
      expect(stmts.length, `migration ${n + 1}`).toBeGreaterThan(0);
      for (const s of stmts) {
        expect(s.trim().length).toBeGreaterThan(0);
        const pieces = pluginSplit(s);
        expect(pieces.filter((p) => p.trim() !== '' && p.trim() !== ';'), `migration ${n + 1}: ${s.slice(0, 50)}`).toHaveLength(1);
        expect(pieces.every((p) => p.trim() !== '' && p.trim() !== ';')).toBe(true);
      }
    }
  });
  it('running the split statements one by one yields the same schema version as migrate()', async () => {
    const db = await openSqlJsDb();
    for (const sql of [m1, m2, m3, m4, m5, m6]) for (const s of splitSqlStatements(sql)) await db.exec(s);
    await db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    const ref = await openSqlJsDb();
    await migrate(ref);
    const names = (d: typeof db) => d.all<{ name: string }>("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name");
    expect(await names(db)).toEqual(await names(ref));
  });
});
