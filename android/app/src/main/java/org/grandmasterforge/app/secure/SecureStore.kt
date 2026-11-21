package org.grandmasterforge.app.secure

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Android Keystore-backed secret storage (BRD Invariant 4, 2.2 "Secrets").
 *
 * A non-exportable AES-256-GCM key lives in AndroidKeyStore; only ciphertext ("v1:<iv>:<ct>", Base64)
 * is written to the private SharedPreferences file gmf_secure_store.xml, which is excluded from Android
 * backup/transfer (res/xml/data_extraction_rules.xml, backup_rules.xml). The entry name is bound as GCM
 * associated data, so a ciphertext cannot be swapped between entries. Values are never logged.
 * If decryption fails (e.g. key lost after a restore), the entry is deleted and null is returned:
 * the player simply signs in to Lichess again.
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
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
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
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
        val ct = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val blob = VERSION + ":" + b64(cipher.iv) + ":" + b64(ct)
        if (!prefs(context).edit().putString(name, blob).commit()) {
            throw GeneralSecurityException("could not persist secret")
        }
    }

    fun get(context: Context, name: String): String? {
        requireName(name)
        val blob = prefs(context).getString(name, null) ?: return null
        return try {
            val parts = blob.split(':')
            if (parts.size != 3 || parts[0] != VERSION) throw GeneralSecurityException("bad format")
            val iv = Base64.decode(parts[1], Base64.NO_WRAP)
            val ct = Base64.decode(parts[2], Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, iv))
            cipher.updateAAD(name.toByteArray(Charsets.UTF_8))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (e: GeneralSecurityException) {
            Log.w(TAG, "secret '$name' could not be decrypted; discarding it (${e.javaClass.simpleName})")
            remove(context, name)
            null
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "secret '$name' is corrupt; discarding it")
            remove(context, name)
            null
        }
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
        } catch (e: java.io.IOException) {
            Log.w(TAG, "could not open keystore", e)
        }
    }

    private fun b64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)
}
