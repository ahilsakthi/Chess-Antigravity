package org.grandmasterforge.app

import android.os.Bundle
import com.getcapacitor.BridgeActivity
import org.grandmasterforge.app.background.AnalysisServicePlugin
import org.grandmasterforge.app.background.LichessSyncPlugin
import org.grandmasterforge.app.backup.BackupFilePlugin
import org.grandmasterforge.app.device.KeepAwakePlugin
import org.grandmasterforge.app.engine.Lc0Plugin
import org.grandmasterforge.app.engine.StockfishPlugin
import org.grandmasterforge.app.lichess.LichessStreamPlugin
import org.grandmasterforge.app.secure.SecureStorePlugin

/**
 * Single activity hosting the Capacitor WebView. Local (in-app) plugins must be registered
 * before super.onCreate(); npm plugins are registered automatically from capacitor.plugins.json.
 */
class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(StockfishPlugin::class.java)
        registerPlugin(Lc0Plugin::class.java)
        registerPlugin(SecureStorePlugin::class.java)
        registerPlugin(AnalysisServicePlugin::class.java)
        registerPlugin(LichessSyncPlugin::class.java)
        registerPlugin(KeepAwakePlugin::class.java)
        registerPlugin(BackupFilePlugin::class.java)
        registerPlugin(LichessStreamPlugin::class.java)
        super.onCreate(savedInstanceState)
    }

    override fun onResume() {
        super.onResume()
        AppVisibility.isForeground = true
    }

    override fun onPause() {
        AppVisibility.isForeground = false
        super.onPause()
    }
}
