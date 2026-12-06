package org.grandmasterforge.app.update

import java.net.URL

/**
 * Which URLs the in-app updater may fetch (BRD Invariant 1, D-26): HTTPS only, and only the project's own
 * GitHub Releases download host plus the two GitHub release-asset CDN hosts that github.com redirects to.
 * Pure Kotlin (no Android classes) so it can be unit-tested on the JVM.
 */
object UpdateUrlPolicy {
    val ALLOWED_HOSTS: Set<String> = setOf(
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
    )

    const val MAX_REDIRECTS = 5

    /** Returns the parsed URL when it is allowed, otherwise null. */
    fun parseAllowed(raw: String): URL? {
        val url = try { URL(raw) } catch (e: Exception) { return null }
        if (!url.protocol.equals("https", ignoreCase = true)) return null
        if (url.userInfo != null) return null
        if (url.port != -1 && url.port != 443) return null
        if (url.host.lowercase() !in ALLOWED_HOSTS) return null
        return url
    }

    /** Resolves a (possibly relative) redirect Location against the current URL and re-checks it. */
    fun resolveRedirect(current: URL, location: String): URL? =
        try { parseAllowed(URL(current, location).toString()) } catch (e: Exception) { null }

    private val SHA256_HEX = Regex("^[0-9a-fA-F]{64}$")

    fun isSha256Hex(s: String): Boolean = SHA256_HEX.matches(s)
}
