package org.grandmasterforge.app.secure

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.security.GeneralSecurityException

/** JS bridge for [SecureStore]: get/set/remove/clear. Implements the SecretStore port (app/src/shared/platform.ts). */
@CapacitorPlugin(name = "SecureStore")
class SecureStorePlugin : Plugin() {

    private fun nameOrReject(call: PluginCall): String? {
        val key = call.getString("key")
        if (key == null || !SecureStore.NAME_PATTERN.matches(key)) {
            call.reject("key must match ${SecureStore.NAME_PATTERN.pattern}", "BAD_ARGS")
            return null
        }
        return key
    }

    @PluginMethod
    fun get(call: PluginCall) {
        val key = nameOrReject(call) ?: return
        val value = SecureStore.get(context, key)
        call.resolve(JSObject().apply { put("value", value ?: JSONObject.NULL) })
    }

    @PluginMethod
    fun set(call: PluginCall) {
        val key = nameOrReject(call) ?: return
        val value = call.getString("value")
        if (value == null) {
            call.reject("value is required", "BAD_ARGS")
            return
        }
        try {
            SecureStore.set(context, key, value)
            call.resolve()
        } catch (e: GeneralSecurityException) {
            call.reject("secure storage failed", "SECURE_STORE_FAILED", e)
        }
    }

    @PluginMethod
    fun remove(call: PluginCall) {
        val key = nameOrReject(call) ?: return
        SecureStore.remove(context, key)
        call.resolve()
    }

    @PluginMethod
    fun clear(call: PluginCall) {
        SecureStore.clear(context)
        call.resolve()
    }
}
