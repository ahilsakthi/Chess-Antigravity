package org.grandmasterforge.app.engine

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.IOException

/**
 * Optional Lc0 / Maia engine (BRD 2.2, 3.9, M1 task 4). Same UCI-over-pipes design as StockfishPlugin.
 * It is only usable when BOTH the executable (jniLibs/<abi>/liblc0.so) and a weights file in
 * files/lc0/ are present; otherwise every method except isAvailable() answers "unavailable" and JS
 * uses the Stockfish fallbacks (lc0Mode OFF / per-phone switch). This build does not bundle Lc0:
 * the M1 feasibility spike decides whether a later build does.
 */
@CapacitorPlugin(name = "Lc0")
class Lc0Plugin : Plugin() {
    private lateinit var engine: EngineController

    override fun load() {
        engine = EngineController(context, "GMF-Lc0", "liblc0.so") { ev, data -> notifyListeners(ev, data) }
    }

    private fun weightsDir() = File(context.filesDir, "lc0")

    private fun findWeights(requested: String?): File? {
        val dir = weightsDir()
        if (requested != null) {
            if (!SAFE_NAME.matches(requested)) return null
            return File(dir, requested).takeIf { it.isFile }
        }
        return dir.listFiles()
            ?.filter { it.isFile && (it.name.endsWith(".pb.gz") || it.name.endsWith(".pb")) }
            ?.minByOrNull { it.name }
    }

    @PluginMethod
    fun isAvailable(call: PluginCall) {
        val a = engine.availability()
        val weights = findWeights(call.getString("weights"))
        if (a.getBoolean("available", false) == true && weights == null) {
            a.put("available", false)
            a.put("reason", "weights-missing")
        }
        weights?.let { a.put("weights", it.name) }
        call.resolve(a)
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val a = engine.availability()
        if (a.getBoolean("available", false) != true) {
            call.unavailable("Lc0 is not bundled in this build (${a.getString("reason")})")
            return
        }
        val weights = findWeights(call.getString("weights"))
        if (weights == null) {
            call.unavailable("Lc0 weights file not found")
            return
        }
        try {
            engine.start(listOf("--weights=${weights.absolutePath}"))
            call.resolve(JSObject().apply { put("running", true) })
        } catch (e: IOException) {
            call.reject(e.message ?: "start failed", "ENGINE_START_FAILED", e)
        }
    }

    @PluginMethod
    fun send(call: PluginCall) {
        val command = call.getString("command")
        if (command.isNullOrBlank()) {
            call.reject("command is required", "BAD_ARGS")
            return
        }
        if (!engine.isRunning) {
            call.unavailable("Lc0 is not running")
            return
        }
        try {
            engine.send(command)
            call.resolve()
        } catch (e: IllegalStateException) {
            call.reject("engine not running", "ENGINE_NOT_RUNNING", e)
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        engine.sendIfRunning("stop")
        call.resolve()
    }

    @PluginMethod
    fun quit(call: PluginCall) {
        engine.quit()
        call.resolve()
    }

    @PluginMethod
    fun isRunning(call: PluginCall) {
        call.resolve(JSObject().apply { put("running", engine.isRunning) })
    }

    override fun handleOnDestroy() {
        engine.shutdown()
    }

    companion object {
        private val SAFE_NAME = Regex("^[A-Za-z0-9._-]{1,128}$")
    }
}
