package org.grandmasterforge.app.secure

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.ProviderException
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.BadPaddingException
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Android Keystore-backed secret storage (BRD Invariant 4, 2.2 "Secrets").
 *
 * A non-exportable AES-256-GCM key lives in AndroidKeyStore; only ciphertext ("v1:<iv>:<ct>", Base64)
 * is written to the private SharedPreferences file gmf_secure_store.xml, which is excluded from Android
 * backup/transfer (res/xml/data_extraction_rules.xml, backup_rules.xml). The entry name is bound as GCM
 * associated data, so a ciphertext cannot be swapped between entries. Values are never logged.
 * Failure policy (build guide M-10): the entry is deleted, and null returned, ONLY when the data or key is
 * known to be permanently unusable (AEADBadTagException, KeyPermanentlyInvalidatedException,
 * UnrecoverableKeyException, or a corrupt/unknown blob): the player then signs in to Lichess again.
 * Transient Keystore trouble (IOException, ProviderException, other GeneralSecurityException) returns null
 * for this call but KEEPS the stored entry, so a momentary Keystore hiccup cannot sign the player out.
 */
object SecureStore {
    private const val TAG = "GMF-SecureStore"
    private const val KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "gmf_secure_store_v1"
    private const val PREFS = "gmf_secure_store"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val TAG_BITS = 128
    private const val VERSION = "v1"
    val NAME_PATTERN = Regex("^[A-Za-z0-9._-]{1,64}$")

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @Synchronized
    @Throws(GeneralSecurityException::class)
    private fun key(): SecretKey {
        val ks = try {
            KeyStore.getInstance(KEYSTORE).apply { load(null) }
        } catch (e: IOException) {
            throw java.security.KeyStoreException("could not open keystore", e)
        }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        gen.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return gen.generateKey()
    }

    private fun requireName(name: String) {
        require(NAME_PATTERN.matches(name)) { "invalid secret name" }
    }

    @Throws(GeneralSecurityException::class)
    fun set(context: Context, name: String, value: String) {
        requireName(name)
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, key())
            cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
            val ct = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            val blob = VERSION + ":" + b64(cipher.iv) + ":" + b64(ct)
            if (!prefs(context).edit().putString(name, blob).commit()) {
                throw GeneralSecurityException("could not persist secret")
            }
        } catch (e: ProviderException) {
            // Keystore providers report transient/driver failures as unchecked ProviderException.
            throw GeneralSecurityException("keystore provider failure", e)
        }
    }

    fun get(context: Context, name: String): String? {
        requireName(name)
        val blob = prefs(context).getString(name, null) ?: return null
        val parts = blob.split(':')
        if (parts.size != 3 || parts[0] != VERSION) return discard(context, name, "stored blob has an unknown format", null)
        return try {
            val iv = Base64.decode(parts[1], Base64.NO_WRAP)
            val ct = Base64.decode(parts[2], Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, iv))
            cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (e: BadPaddingException) {
            // AEADBadTagException (a BadPaddingException): wrong key, wrong AAD or tampered ciphertext.
            discard(context, name, "ciphertext failed authentication", e)
        } catch (e: KeyPermanentlyInvalidatedException) {
            discard(context, name, "key permanently invalidated", e)
        } catch (e: UnrecoverableKeyException) {
            discard(context, name, "key unrecoverable", e)
        } catch (e: IllegalArgumentException) {
            discard(context, name, "stored blob is corrupt", e)
        } catch (e: GeneralSecurityException) {
            keepButFail(name, e) // possibly transient: do NOT delete the token
        } catch (e: ProviderException) {
            keepButFail(name, e)
        } catch (e: IOException) {
            keepButFail(name, e)
        }
    }

    private fun discard(context: Context, name: String, why: String, e: Exception?): String? {
        Log.w(TAG, "secret '$name' discarded: $why (${e?.javaClass?.simpleName ?: "n/a"})")
        remove(context, name)
        return null
    }

    private fun keepButFail(name: String, e: Exception): String? {
        Log.w(TAG, "secret '$name' temporarily unreadable, kept (${e.javaClass.simpleName})")
        return null
    }

    fun remove(context: Context, name: String) {
        requireName(name)
        prefs(context).edit().remove(name).commit()
    }

    /** FR-DATA-03 "delete all data": wipes every entry AND deletes the Keystore key. */
    fun clear(context: Context) {
        prefs(context).edit().clear().commit()
        try {
            val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS)
        } catch (e: GeneralSecurityException) {
            Log.w(TAG, "could not delete keystore key", e)
        } catch (e: IOException) {
            Log.w(TAG, "could not open keystore", e)
        } catch (e: ProviderException) {
            Log.w(TAG, "keystore provider failure while clearing", e)
        }
    }

    private fun b64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)
}
