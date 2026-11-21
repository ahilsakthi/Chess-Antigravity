package org.grandmasterforge.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import org.grandmasterforge.app.engine.EngineController
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * M1 gate (x86_64 emulator): the packaged libstockfish.so is extracted, executable, speaks UCI,
 * returns a legal-looking bestmove at depth >= 20, and is restarted after a hard kill (crash path that
 * makes JS fall back to WASM). The arm64 binary is checked on the player's phone (docs/SMOKE_TEST.md).
 */
@RunWith(AndroidJUnit4::class)
class StockfishEngineSmokeTest {
    private val ctx = InstrumentationRegistry.getInstrumentation().targetContext
    private val lines = CopyOnWriteArrayList<String>()
    private val events = CopyOnWriteArrayList<Pair<String, JSObject>>()
    @Volatile private var latch: CountDownLatch? = null
    @Volatile private var waitFor: (String) -> Boolean = { false }
    private lateinit var engine: EngineController

    @Before
    fun setUp() {
        engine = EngineController(ctx, "GMF-Test", "libstockfish.so") { ev, data ->
            events.add(ev to data)
            if (ev == "output") {
                val arr = data.getJSONArray("lines")
                for (i in 0 until arr.length()) {
                    val l = arr.getString(i)
                    lines.add(l)
                    if (waitFor(l)) latch?.countDown()
                }
            } else if (waitFor("event:$ev")) {
                latch?.countDown()
            }
        }
    }

    @After
    fun tearDown() {
        engine.shutdown()
    }

    private fun sendAndWait(cmd: String, timeoutSec: Long, pred: (String) -> Boolean): Boolean {
        val l = CountDownLatch(1)
        latch = l
        waitFor = pred
        engine.send(cmd)
        return l.await(timeoutSec, TimeUnit.SECONDS)
    }

    @Test
    fun binaryIsPackagedAndExecutable() {
        val a = engine.availability()
        assertTrue("stockfish not available: ${a.getString("reason")} abi=${a.getString("abi")}", a.getBoolean("available", false) == true)
    }

    @Test
    fun returnsBestmoveAtDepth20() {
        engine.start(emptyList())
        assertTrue("no uciok", sendAndWait("uci", 30) { it == "uciok" })
        assertTrue(lines.any { it.startsWith("id name Stockfish") })
        assertTrue("no readyok", sendAndWait("setoption name Threads value 2\nsetoption name Hash value 64\nisready", 30) { it == "readyok" })
        val ok = sendAndWait(
            "position fen r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3\ngo depth 20",
            180,
        ) { it.startsWith("bestmove") }
        assertTrue("no bestmove within 180 s", ok)
        val best = lines.last { it.startsWith("bestmove") }.split(" ")[1]
        assertTrue("bestmove '$best' is not a UCI move", Regex("^[a-h][1-8][a-h][1-8][qrbn]?$").matches(best))
        assertTrue("never reached depth 20", lines.any { it.startsWith("info depth 20 ") })
    }

    @Test
    fun uciEloLimitIsAccepted() {
        engine.start(emptyList())
        assertTrue(sendAndWait("uci", 30) { it == "uciok" })
        assertTrue(lines.any { it.contains("option name UCI_Elo") })
        assertTrue(lines.any { it.contains("option name UCI_LimitStrength") })
        assertTrue(sendAndWait("setoption name UCI_LimitStrength value true\nsetoption name UCI_Elo value 1600\nisready", 30) { it == "readyok" })
        assertTrue(sendAndWait("position startpos\ngo movetime 500", 30) { it.startsWith("bestmove") })
    }

    @Test
    fun hardKillIsReportedAsCrashAndRestarted() {
        engine.start(emptyList())
        assertTrue(sendAndWait("uci", 30) { it == "uciok" })
        val restarted = CountDownLatch(1)
        latch = restarted
        waitFor = { it == "event:restarted" }
        engine.kill()
        assertTrue("engine was not restarted", restarted.await(15, TimeUnit.SECONDS))
        val exit = events.first { it.first == "exit" }.second
        assertEquals(true, exit.getBoolean("crashed", false))
        assertEquals(true, exit.getBoolean("willRestart", false))
        assertTrue(engine.isRunning)
        assertTrue(sendAndWait("isready", 30) { it == "readyok" })
    }
}
