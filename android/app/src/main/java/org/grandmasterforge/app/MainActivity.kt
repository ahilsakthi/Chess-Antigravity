package org.grandmasterforge.app

import android.content.Intent
import android.net.Uri
import android.os.Build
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
        // Share-to-app (FR-LICH-05): a shared PGN becomes a grandmasterforge://import?pgn=... VIEW intent BEFORE the bridge
        // reads the launch intent, so the web layer receives it like any deep link (app/src/platform/deepLinks.ts).
        shareToImportIntent(intent)?.let { intent = it }
        super.onCreate(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(shareToImportIntent(intent) ?: intent)
    }

    /** Turns ACTION_SEND text (or a shared .pgn file) into the import deep link; null for every other intent. */
    private fun shareToImportIntent(src: Intent): Intent? {
        if (src.action != Intent.ACTION_SEND) return null
        val text = src.getStringExtra(Intent.EXTRA_TEXT) ?: readSharedStream(src) ?: return null
        val capped = if (text.length > MAX_SHARED_CHARS) text.substring(0, MAX_SHARED_CHARS) else text
        return Intent(src).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse("grandmasterforge://import?pgn=" + Uri.encode(capped))
        }
    }

    private fun readSharedStream(src: Intent): String? {
        val uri: Uri = (if (Build.VERSION.SDK_INT >= 33) src.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else @Suppress("DEPRECATION") src.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)) ?: return null
        return try {
            contentResolver.openInputStream(uri)?.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8192)
                while (out.size() < MAX_SHARED_CHARS) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                }
                out.toString(Charsets.UTF_8.name())
            }
        } catch (e: Exception) {
            null
        }
    }

    private companion object {
        const val MAX_SHARED_CHARS = 200_000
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
