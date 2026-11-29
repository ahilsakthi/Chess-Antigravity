package org.grandmasterforge.app

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.grandmasterforge.app.secure.SecureStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

/** Invariant 4 / FR-DATA-03: Keystore round trip, no plaintext at rest, clear() wipes everything. */
@RunWith(AndroidJUnit4::class)
class SecureStoreTest {
    private val ctx = InstrumentationRegistry.getInstrumentation().targetContext

    @After
    fun tearDown() = SecureStore.clear(ctx)

    @Test
    fun roundTripWithoutPlaintextAtRest() {
        val secret = "lip_TESTTOKEN_1234567890"
        SecureStore.set(ctx, "lichess_token", secret)
        assertEquals(secret, SecureStore.get(ctx, "lichess_token"))
        val raw = ctx.getSharedPreferences("gmf_secure_store", Context.MODE_PRIVATE).all.values.joinToString()
        assertFalse("plaintext token found at rest", raw.contains(secret))
        SecureStore.remove(ctx, "lichess_token")
        assertNull(SecureStore.get(ctx, "lichess_token"))
    }

    @Test
    fun ciphertextIsBoundToItsName() {
        SecureStore.set(ctx, "a", "value-a")
        val prefs = ctx.getSharedPreferences("gmf_secure_store", Context.MODE_PRIVATE)
        prefs.edit().putString("b", prefs.getString("a", null)).commit()
        assertNull("swapped ciphertext must not decrypt", SecureStore.get(ctx, "b"))
        assertEquals("value-a", SecureStore.get(ctx, "a"))
    }

    @Test
    fun corruptBlobIsDiscarded() {
        val prefs = ctx.getSharedPreferences("gmf_secure_store", Context.MODE_PRIVATE)
        prefs.edit().putString("c", "garbage").commit()
        assertNull(SecureStore.get(ctx, "c"))
        assertFalse("corrupt entry must be deleted", prefs.contains("c"))
    }

    @Test
    fun clearRemovesEverything() {
        SecureStore.set(ctx, "x", "1")
        SecureStore.clear(ctx)
        assertNull(SecureStore.get(ctx, "x"))
        SecureStore.set(ctx, "y", "2") // a fresh key is generated after clear()
        assertEquals("2", SecureStore.get(ctx, "y"))
    }
}
