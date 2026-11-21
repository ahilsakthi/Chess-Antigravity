package org.grandmasterforge.app.background

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.grandmasterforge.app.numberLong
import org.grandmasterforge.app.secure.SecureStore
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * JS control of the daily Lichess import and access to its staging files (see LichessSyncWorker for the design).
 */
@CapacitorPlugin(name = "LichessSync")
class LichessSyncPlugin : Plugin() {

    @PluginMethod
    fun configure(call: PluginCall) {
        val cfg = LichessSyncConfig.load(context)
        call.getString("username")?.let {
            if (!LichessSyncConfig.USERNAME.matches(it)) {
                call.reject("invalid Lichess username", "BAD_ARGS")
                return
            }
            cfg.username = it
        }
        call.getString("tokenKey")?.let {
            if (!SecureStore.NAME_PATTERN.matches(it)) {
                call.reject("invalid tokenKey", "BAD_ARGS")
                return
            }
            cfg.tokenKey = it
        }
        call.numberLong("sinceMs")?.let { cfg.sinceMs = it.coerceAtLeast(0L) }
        call.getBoolean("requireUnmetered")?.let { cfg.requireUnmetered = it }
        call.getBoolean("enabled")?.let { cfg.enabled = it }
        LichessSyncConfig.applySchedule(context)
        call.resolve(statusOf(cfg))
    }

    /** Sets the "since" cursor after JS has ingested games itself (e.g. the on-open import). */
    @PluginMethod
    fun setCursor(call: PluginCall) {
        val since = call.numberLong("sinceMs")
        if (since == null || since < 0) {
            call.reject("sinceMs is required", "BAD_ARGS")
            return
        }
        val cfg = LichessSyncConfig.load(context)
        if (since > cfg.sinceMs) cfg.sinceMs = since
        call.resolve(statusOf(cfg))
    }

    @PluginMethod
    fun status(call: PluginCall) {
        call.resolve(statusOf(LichessSyncConfig.load(context)))
    }

    @PluginMethod
    fun runNow(call: PluginCall) {
        LichessSyncConfig.runOnce(context)
        call.resolve()
    }

    @PluginMethod
    fun listStaged(call: PluginCall) {
        val files = LichessSyncConfig.stagingDir(context)
            .listFiles { f -> LichessSyncConfig.STAGED_NAME.matches(f.name) }
            ?.sortedBy { it.name }
            ?: emptyList()
        val arr = JSArray()
        for (f in files) {
            arr.put(JSObject().apply {
                put("name", f.name)
                put("bytes", f.length())
            })
        }
        call.resolve(JSObject().apply { put("files", arr) })
    }

    @PluginMethod
    fun readStaged(call: PluginCall) {
        val f = stagedFile(call) ?: return
        try {
            call.resolve(JSObject().apply { put("ndjson", f.readText(Charsets.UTF_8)) })
        } catch (e: IOException) {
            call.reject("could not read staged file", "IO_ERROR", e)
        }
    }

    @PluginMethod
    fun deleteStaged(call: PluginCall) {
        val f = stagedFile(call) ?: return
        f.delete()
        call.resolve()
    }

    /** FR-DATA-03: stop the job and forget every Lichess sync setting and staged file. */
    @PluginMethod
    fun reset(call: PluginCall) {
        val cfg = LichessSyncConfig.load(context)
        cfg.clearAll()
        LichessSyncConfig.applySchedule(context)
        LichessSyncConfig.stagingDir(context).listFiles()?.forEach { it.delete() }
        call.resolve()
    }

    private fun stagedFile(call: PluginCall): File? {
        val name = call.getString("name")
        if (name == null || !LichessSyncConfig.STAGED_NAME.matches(name)) {
            call.reject("invalid staged file name", "BAD_ARGS")
            return null
        }
        val f = File(LichessSyncConfig.stagingDir(context), name)
        if (!f.isFile) {
            call.reject("staged file not found", "NOT_FOUND")
            return null
        }
        return f
    }

    private fun statusOf(cfg: LichessSyncConfig) = JSObject().apply {
        put("enabled", cfg.enabled)
        put("username", cfg.username ?: JSONObject.NULL)
        put("sinceMs", cfg.sinceMs)
        put("requireUnmetered", cfg.requireUnmetered)
        put("lastRunAt", if (cfg.lastRunAt > 0) cfg.lastRunAt else JSONObject.NULL)
        put("lastResult", cfg.lastResult ?: JSONObject.NULL)
        put("lastGameCount", cfg.lastGameCount)
    }
}
