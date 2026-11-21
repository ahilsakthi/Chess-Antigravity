package org.grandmasterforge.app

/**
 * Whether the UI is currently in the foreground. Used by LichessSyncWorker to stay out of the way
 * while the app is open: the JS side then owns the single global Lichess request queue (FR-LICH-06),
 * so the background job never issues a concurrent Lichess request.
 */
object AppVisibility {
    @Volatile
    var isForeground: Boolean = false
}
