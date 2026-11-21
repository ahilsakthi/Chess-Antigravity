package org.grandmasterforge.app.backup

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import org.grandmasterforge.app.R
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream

/**
 * Backup file export/restore without extra npm dependencies (FR-DATA-01, Invariant 1):
 *  - saveAs(): Storage Access Framework "Create document" — the player picks any location,
 *    including Google Drive, which appears as a document provider.
 *  - share(): Android share sheet (ACTION_SEND) with a FileProvider URI from cache/share/.
 *  - pick(): SAF "Open document" to choose a backup file for restore.
 * The file bytes cross the bridge as Base64. The caller (backup.ts) guarantees the payload never
 * contains the Lichess token.
 */
@CapacitorPlugin(name = "BackupFile")
class BackupFilePlugin : Plugin() {

    private var pendingExport: File? = null

    @PluginMethod
    fun saveAs(call: PluginCall) {
        val name = fileNameOrReject(call) ?: return
        val bytes = decodeOrReject(call) ?: return
        val mime = call.getString("mimeType") ?: DEFAULT_MIME
        try {
            val tmp = File(context.cacheDir, "pending_export.bin")
            tmp.writeBytes(bytes)
            pendingExport = tmp
        } catch (e: IOException) {
            call.reject("could not prepare backup file", "IO_ERROR", e)
            return
        }
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, name)
        }
        startActivityForResult(call, intent, "onSaveAsResult")
    }

    @ActivityCallback
    fun onSaveAsResult(call: PluginCall?, result: ActivityResult) {
        val tmp = pendingExport
        pendingExport = null
        if (call == null) {
            tmp?.delete()
            return
        }
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null || tmp == null) {
            tmp?.delete()
            call.resolve(JSObject().apply { put("saved", false) })
            return
        }
        try {
            val out = try {
                context.contentResolver.openOutputStream(uri, "wt")
            } catch (_: IllegalArgumentException) {
                context.contentResolver.openOutputStream(uri, "w")
            } ?: throw IOException("provider returned no stream")
            out.use { o -> tmp.inputStream().use { it.copyTo(o) } }
            call.resolve(JSObject().apply {
                put("saved", true)
                put("uri", uri.toString())
            })
        } catch (e: Exception) {
            call.reject("could not write the backup file", "IO_ERROR", e)
        } finally {
            tmp.delete()
        }
    }

    @PluginMethod
    fun share(call: PluginCall) {
        val name = fileNameOrReject(call) ?: return
        val bytes = decodeOrReject(call) ?: return
        val mime = call.getString("mimeType") ?: DEFAULT_MIME
        try {
            val dir = File(context.cacheDir, "share").apply { mkdirs() }
            val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
            dir.listFiles()?.forEach { if (it.lastModified() < cutoff) it.delete() }
            val f = File(dir, name)
            f.writeBytes(bytes)
            val uri: Uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", f)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                clipData = ClipData.newRawUri(name, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(send, context.getString(R.string.backup_share_title))
            activity.runOnUiThread {
                try {
                    activity.startActivity(chooser)
                    call.resolve(JSObject().apply { put("shared", true) })
                } catch (e: Exception) {
                    call.reject("no app can receive the file", "NO_TARGET", e)
                }
            }
        } catch (e: IOException) {
            call.reject("could not prepare file", "IO_ERROR", e)
        }
    }

    @PluginMethod
    fun pick(call: PluginCall) {
        val types = call.getArray("mimeTypes")?.toList<String>()?.filterIsInstance<String>().orEmpty()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            if (types.isNotEmpty()) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
        }
        startActivityForResult(call, intent, "onPickResult")
    }

    @ActivityCallback
    fun onPickResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            call.resolve(JSObject().apply { put("cancelled", true) })
            return
        }
        try {
            val name = displayName(uri)
            val bytes = context.contentResolver.openInputStream(uri)?.use { readCapped(it) }
                ?: throw IOException("provider returned no stream")
            call.resolve(JSObject().apply {
                put("cancelled", false)
                put("name", name ?: org.json.JSONObject.NULL)
                put("size", bytes.size)
                put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
            })
        } catch (e: Exception) {
            call.reject("could not read the selected file", "IO_ERROR", e)
        }
    }

    private fun displayName(uri: Uri): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    private fun readCapped(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > MAX_BYTES) throw IOException("file is larger than ${MAX_BYTES / (1024 * 1024)} MB")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun fileNameOrReject(call: PluginCall): String? {
        val name = call.getString("fileName")
        if (name == null || !SAFE_NAME.matches(name)) {
            call.reject("fileName must match ${SAFE_NAME.pattern}", "BAD_ARGS")
            return null
        }
        return name
    }

    private fun decodeOrReject(call: PluginCall): ByteArray? {
        val data = call.getString("data")
        if (data == null) {
            call.reject("data (base64) is required", "BAD_ARGS")
            return null
        }
        return try {
            Base64.decode(data, Base64.DEFAULT).also {
                if (it.size > MAX_BYTES) throw IllegalArgumentException("too large")
            }
        } catch (e: IllegalArgumentException) {
            call.reject("data is not valid base64 or is too large", "BAD_ARGS", e)
            null
        }
    }

    companion object {
        private const val DEFAULT_MIME = "application/octet-stream"
        private const val MAX_BYTES = 200L * 1024 * 1024
        private val SAFE_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
    }
}
