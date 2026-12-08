package com.jarvis.companion

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** Minimal JSON client for the RIO companion API. No secrets other than the
 *  device token are ever sent; the token travels only in the X-Jarvis-Device
 *  header, and UrlPolicy guarantees it never goes over clear-text HTTP to a
 *  non-local host. */
class ApiClient(private val store: SecureStore) {

    data class Reply(val code: Int, val json: JSONObject?)

    private fun request(method: String, path: String, body: JSONObject?, useDeviceToken: Boolean, retryOnNetworkError: Boolean, cb: (Reply) -> Unit) {
        thread {
            val base = (store.backendUrl ?: "").trimEnd('/')
            UrlPolicy.rejectionReason(base)?.let { reason ->
                cb(Reply(0, JSONObject().put("error", reason))); return@thread
            }
            var attempt = 0
            while (true) {
                attempt++
                var conn: HttpURLConnection? = null
                try {
                    conn = (URL(base + path).openConnection() as HttpURLConnection).apply {
                        requestMethod = method
                        connectTimeout = 15000
                        readTimeout = 900000
                        setRequestProperty("Content-Type", "application/json")
                        if (useDeviceToken) store.token()?.let { setRequestProperty("X-Jarvis-Device", it) }
                        if (body != null) { doOutput = true; outputStream.write(body.toString().toByteArray(Charsets.UTF_8)) }
                    }
                    val code = conn.responseCode
                    val text = (if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.readText() ?: ""
                    cb(Reply(code, runCatching { JSONObject(text) }.getOrNull()))
                    return@thread
                } catch (e: Exception) {
                    if (retryOnNetworkError && attempt == 1) {
                        // Connection recovery: one retry after a short pause (e.g. Wi-Fi blip,
                        // backend mid-restart). Only used for idempotent reads.
                        try { Thread.sleep(1500) } catch (_: InterruptedException) { }
                        continue
                    }
                    cb(Reply(0, JSONObject().put("error", e.message ?: "network error")))
                    return@thread
                } finally { conn?.disconnect() }
            }
        }
    }

    /** Exchange the 6-digit code shown in the desktop Command Center for a device token. */
    fun pair(code: String, deviceName: String, cb: (Reply) -> Unit) =
        request("POST", "/api/companion/pair/complete", JSONObject().put("code", code).put("deviceName", deviceName), false, false, cb)

    fun state(cb: (Reply) -> Unit) = request("GET", "/api/companion/session/state", null, true, true, cb)

    fun message(text: String, cb: (Reply) -> Unit) =
        request("POST", "/api/companion/session/message", JSONObject().put("text", text), true, false, cb)

    fun emergencyStop(cb: (Reply) -> Unit) =
        request("POST", "/api/companion/session/emergency-stop", JSONObject(), true, false, cb)

    /** Speech-to-text via the RIO backend's local whisper.cpp pipeline. */
    fun transcribe(audioBase64Wav: String, cb: (Reply) -> Unit) =
        request("POST", "/api/companion/session/transcribe", JSONObject().put("audioBase64", audioBase64Wav), true, false, cb)

    /** Text-to-speech via the RIO backend voice service (cloned voice -> Piper fallback).
     *  Reply JSON carries audioBase64 (WAV) + engine label on success. */
    fun speak(text: String, cb: (Reply) -> Unit) =
        request("POST", "/api/companion/session/speak", JSONObject().put("text", text), true, false, cb)
}
