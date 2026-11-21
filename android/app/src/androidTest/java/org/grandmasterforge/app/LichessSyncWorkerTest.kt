package org.grandmasterforge.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.ListenableWorker
import androidx.work.testing.TestWorkerBuilder
import org.grandmasterforge.app.background.LichessSyncConfig
import org.grandmasterforge.app.background.LichessSyncWorker
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.Executors

/** The worker is a no-op (no network) while disabled or while the app is in the foreground. */
@RunWith(AndroidJUnit4::class)
class LichessSyncWorkerTest {
    private val ctx = InstrumentationRegistry.getInstrumentation().targetContext

    private fun run(): ListenableWorker.Result =
        TestWorkerBuilder.from(ctx, LichessSyncWorker::class.java, Executors.newSingleThreadExecutor()).build().doWork()

    @Test
    fun disabledDoesNothing() {
        val cfg = LichessSyncConfig.load(ctx)
        cfg.clearAll()
        assertEquals(ListenableWorker.Result.success(), run())
        assertEquals("DISABLED", cfg.lastResult)
    }

    @Test
    fun skipsWhileAppIsOpen() {
        val cfg = LichessSyncConfig.load(ctx)
        cfg.clearAll()
        cfg.enabled = true
        cfg.username = "some_player"
        AppVisibility.isForeground = true
        try {
            assertEquals(ListenableWorker.Result.success(), run())
            assertEquals("SKIPPED_APP_OPEN", cfg.lastResult)
        } finally {
            AppVisibility.isForeground = false
            cfg.clearAll()
        }
    }
}
