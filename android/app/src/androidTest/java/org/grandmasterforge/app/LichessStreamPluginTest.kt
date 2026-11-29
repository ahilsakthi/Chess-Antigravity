package org.grandmasterforge.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.grandmasterforge.app.lichess.LichessStreamPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

/**
 * C-4 native part. Only the request policy is exercised here (no network in CI):
 * the streaming loop, read timeout, close()/destroy handling and the real lichess.org handshake are
 * COMPILE-ONLY in CI and are covered by the player's smoke test (docs/SMOKE_TEST.md, "Lichess bot game").
 * Registration with the bridge is asserted in PluginRegistrationTest.
 */
@RunWith(AndroidJUnit4::class)
class LichessStreamPluginTest {
    @Test
    fun onlyTheTwoAllowedPathsAreProduced() {
        assertEquals("/api/stream/event", LichessStreamPolicy.pathFor(null, true))
        assertEquals("/api/board/game/stream/AbCd1234", LichessStreamPolicy.pathFor("AbCd1234", false))
        assertEquals("https://lichess.org", LichessStreamPolicy.HOST)
    }

    @Test
    fun anythingElseIsRejected() {
        assertNull(LichessStreamPolicy.pathFor(null, false))
        assertNull(LichessStreamPolicy.pathFor("AbCd1234", true))
        assertNull(LichessStreamPolicy.pathFor("short", false))
        assertNull(LichessStreamPolicy.pathFor("../../account", false))
        assertNull(LichessStreamPolicy.pathFor("AbCd1234/../x", false))
        assertNull(LichessStreamPolicy.pathFor("AbCd1234?token=x", false))
        assertNull(LichessStreamPolicy.pathFor("AbCd1234\nHost: evil", false))
    }
}
