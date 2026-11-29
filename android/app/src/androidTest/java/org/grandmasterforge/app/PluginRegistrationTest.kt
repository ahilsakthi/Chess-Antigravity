package org.grandmasterforge.app

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith

/** The app launches offline and every local plugin is registered with the Capacitor bridge. */
@RunWith(AndroidJUnit4::class)
class PluginRegistrationTest {
    @Test
    fun localPluginsAreRegistered() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                for (name in listOf("Stockfish", "Lc0", "SecureStore", "AnalysisService", "LichessSync", "KeepAwake", "BackupFile", "LichessStream", "CapacitorSQLite")) {
                    assertNotNull("plugin $name not registered", activity.getBridge().getPlugin(name))
                }
            }
        }
    }
}
