package org.grandmasterforge.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import net.zetetic.database.sqlcipher.SQLiteDatabase
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * M1 gate: SELECT json_valid('{}') works with the SQLite build that @capacitor-community/sqlite bundles
 * (SQLCipher for Android, same version pinned in variables.gradle). The schema relies on JSON1.
 */
@RunWith(AndroidJUnit4::class)
class SqliteJsonSmokeTest {
    @Test
    fun jsonValidIsAvailable() {
        System.loadLibrary("sqlcipher")
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val file = File(ctx.cacheDir, "json_smoke.db").apply { delete() }
        val db = SQLiteDatabase.openOrCreateDatabase(file, "", null, null)
        try {
            db.query("SELECT json_valid('{}'), json_valid('{bad'), json_extract('{\"a\":7}', '$.a')").use { c ->
                c.moveToFirst()
                assertEquals(1, c.getInt(0))
                assertEquals(0, c.getInt(1))
                assertEquals(7, c.getInt(2))
            }
            // Foreign keys + triggers are used throughout 001_initial.sql.
            db.execSQL("PRAGMA foreign_keys = ON")
            db.execSQL("CREATE TABLE t (id INTEGER PRIMARY KEY, j TEXT CHECK (json_valid(j)))")
            db.execSQL("CREATE TRIGGER no_del BEFORE DELETE ON t BEGIN SELECT RAISE(ABORT, 'blocked'); END")
            db.execSQL("INSERT INTO t (j) VALUES ('{\"ok\":true}')")
            var blocked = false
            try {
                db.execSQL("DELETE FROM t")
            } catch (e: Exception) {
                blocked = e.message?.contains("blocked") == true
            }
            assertEquals(true, blocked)
        } finally {
            db.close()
            file.delete()
        }
    }
}
