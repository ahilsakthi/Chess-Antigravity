package org.grandmasterforge.app.device

import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Keeps the screen on during games (BRD 6.2). Uses FLAG_KEEP_SCREEN_ON, so no WAKE_LOCK is needed for this. */
@CapacitorPlugin(name = "KeepAwake")
class KeepAwakePlugin : Plugin() {
    @Volatile private var kept = false

    @PluginMethod
    fun keepAwake(call: PluginCall) {
        activity.runOnUiThread {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            kept = true
            call.resolve()
        }
    }

    @PluginMethod
    fun allowSleep(call: PluginCall) {
        activity.runOnUiThread {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            kept = false
            call.resolve()
        }
    }

    @PluginMethod
    fun isKeptAwake(call: PluginCall) {
        call.resolve(JSObject().apply { put("isKeptAwake", kept) })
    }
}
