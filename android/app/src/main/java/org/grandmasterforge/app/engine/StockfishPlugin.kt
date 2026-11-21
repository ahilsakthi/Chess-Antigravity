package org.grandmasterforge.app.engine

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.IOException

/**
 * Native Stockfish (BRD 2.2, M1 task 3). The binary ships as jniLibs/<abi>/libstockfish.so and is
 * extracted by the installer to applicationInfo.nativeLibraryDir (useLegacyPackaging), where it can be
 * executed with ProcessBuilder. JS speaks plain UCI: send("position fen ..."), send("go depth 20"), ...
 *
 * Events: "output" {lines: string[]}, "exit" {code, crashed, willRestart}, "restarted" {}.
 * Threads/Hash/MultiPV/UCI_LimitStrength/UCI_Elo are ordinary UCI "setoption" commands sent by JS.
 */
@CapacitorPlugin(name = "Stockfish")
class StockfishPlugin : Plugin() {
    private lateinit var engine: EngineController

    override fun load() {
        engine = EngineController(context, "GMF-Stockfish", "libstockfish.so") { ev, data -> notifyListeners(ev, data) }
    }

    @PluginMethod
    fun isAvailable(call: PluginCall) {
        call.resolve(engine.availability())
    }

    @PluginMethod
    fun start(call: PluginCall) {
        try {
            engine.start(emptyList())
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
        try {
            engine.send(command)
            call.resolve()
        } catch (e: IllegalStateException) {
            call.reject("engine not running", "ENGINE_NOT_RUNNING", e)
        }
    }

    /** UCI "stop" — ends the current search; the engine still prints bestmove. */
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

    /** Hard-kills the process (reported as a crash). For tests of the WASM fallback path (M1 gate). */
    @PluginMethod
    fun kill(call: PluginCall) {
        engine.kill()
        call.resolve()
    }

    @PluginMethod
    fun isRunning(call: PluginCall) {
        call.resolve(JSObject().apply { put("running", engine.isRunning) })
    }

    override fun handleOnDestroy() {
        engine.shutdown()
    }
}
