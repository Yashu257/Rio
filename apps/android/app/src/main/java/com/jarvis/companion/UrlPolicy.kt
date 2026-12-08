package com.jarvis.companion

import java.net.URL

/**
 * Backend address policy (Phase 3/5 security):
 *  - HTTPS is allowed for any host (required for remote/hosted backends).
 *  - Plain HTTP is allowed ONLY for trusted local addresses: localhost,
 *    *.local, and private/loopback/link-local IPv4 ranges — i.e. the
 *    same-network configuration. A public host over HTTP is refused with
 *    an explanation, so the device token is never sent in clear text
 *    across the internet.
 * Pure functions (no Android APIs) so they are JVM-unit-testable.
 */
object UrlPolicy {

    /** Returns a human-readable rejection reason, or null if the address is allowed. */
    fun rejectionReason(raw: String): String? {
        val u = raw.trim()
        if (u.isEmpty()) return "Enter the backend address."
        val url = runCatching { URL(u) }.getOrNull()
            ?: return "That address is not a valid URL. Example: http://192.168.1.10:4177 or https://rio.example.com"
        val host = url.host ?: return "The address has no host."
        return when (url.protocol) {
            "https" -> null
            "http" -> if (isLocalHost(host)) null
                      else "Refused: \"$host\" is a remote address, and remote backends must use HTTPS so your device token is never sent unencrypted. Use the https:// address, or connect on your trusted home network."
            else -> "Only http:// (local network) and https:// addresses are supported."
        }
    }

    fun isAllowed(raw: String): Boolean = rejectionReason(raw) == null

    /** Normalizes for storage: trims whitespace and any trailing slash. Null if not a URL. */
    fun normalize(raw: String): String? {
        val u = raw.trim().trimEnd('/')
        return runCatching { URL(u); u }.getOrNull()
    }

    private fun isLocalHost(host: String): Boolean {
        val h = host.lowercase()
        if (h == "localhost" || h.endsWith(".local")) return true
        val parts = h.split(".")
        if (parts.size != 4) return false
        val n = parts.map { it.toIntOrNull() ?: return false }
        if (n.any { it !in 0..255 }) return false
        return when {
            n[0] == 10 -> true                                  // 10.0.0.0/8
            n[0] == 127 -> true                                 // loopback
            n[0] == 192 && n[1] == 168 -> true                  // 192.168.0.0/16
            n[0] == 172 && n[1] in 16..31 -> true               // 172.16.0.0/12
            n[0] == 169 && n[1] == 254 -> true                  // link-local
            else -> false
        }
    }
}
