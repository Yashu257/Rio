package com.jarvis.companion

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.view.Gravity
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Locale
import kotlin.concurrent.thread

/**
 * RIO Companion — single-activity app (framework APIs only, no AndroidX).
 * Screens: Pairing -> Chat -> Status & Safety (incl. server settings).
 *
 * Voice is REAL backend voice, not on-device synthesis: recording is raw
 * 16 kHz WAV captured with AudioRecord and transcribed by the RIO backend's
 * local whisper.cpp; replies are spoken by the backend voice service
 * (cloned XTTS voice -> Piper) and played with MediaPlayer. The phone never
 * runs the 4 GB model. Android TTS is used only as a clearly-labelled
 * fallback when the backend voice is unreachable.
 *
 * A companion can chat and ENGAGE the emergency stop; it can never approve
 * tasks or resume from a stop — owner-only on the backend, by design.
 */
class MainActivity : Activity() {
    private lateinit var store: SecureStore
    private lateinit var api: ApiClient
    private var tts: TextToSpeech? = null
    private var player: MediaPlayer? = null
    private var lastReply = ""
    private var inChat = false
    private var resumeRefresh: (() -> Unit)? = null

    @Volatile private var recording = false
    private var recordThread: Thread? = null
    private val pcm = ByteArrayOutputStream()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = SecureStore(this)
        api = ApiClient(store)
        tts = TextToSpeech(this) { if (it == TextToSpeech.SUCCESS) tts?.language = Locale.UK }
        if (store.token() == null) showPairing() else showChat()
    }

    override fun onResume() { super.onResume(); if (inChat) resumeRefresh?.invoke() }

    override fun onDestroy() { stopRecording(); stopPlayback(); tts?.shutdown(); super.onDestroy() }

    // ---------- small UI helpers ----------
    private fun rootLayout(): LinearLayout {
        val l = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(36, 48, 36, 36); setBackgroundColor(Color.rgb(13, 17, 23)) }
        setContentView(ScrollView(this).apply { addView(l) })
        return l
    }
    private fun label(text: String, size: Float = 16f, color: Int = Color.rgb(230, 237, 243)) =
        TextView(this).apply { this.text = text; textSize = size; setTextColor(color) }
    private fun input(hint: String) = EditText(this).apply { this.hint = hint; setTextColor(Color.WHITE); setHintTextColor(Color.GRAY) }
    private fun button(text: String, color: Int = Color.rgb(35, 134, 54)) =
        Button(this).apply { this.text = text; setBackgroundColor(color); setTextColor(Color.WHITE) }

    // ---------- pairing ----------
    private fun showPairing() {
        inChat = false
        val l = rootLayout()
        l.addView(label("RIO Companion", 24f))
        l.addView(label("1) On the desktop Command Center, start pairing to get a 6-digit code.\n2) Enter the backend address and the code below. The code is single-use and expires in 10 minutes.\n\nLocal network addresses (http://192.168.…) are fine on your trusted Wi-Fi. Remote addresses must use https://.", 14f, Color.rgb(160, 170, 180)))
        val url = input("Backend URL, e.g. http://192.168.1.10:4177").apply { setText(store.backendUrl ?: "") }
        val code = input("6-digit pairing code")
        val name = input("This device's name").apply { setText(android.os.Build.MODEL ?: "Android") }
        val status = label("", 14f, Color.rgb(248, 113, 113))
        val pairBtn = button("Pair this device")
        pairBtn.setOnClickListener {
            val normalized = UrlPolicy.normalize(url.text.toString())
            val reason = UrlPolicy.rejectionReason(url.text.toString())
            if (normalized == null || reason != null) { status.text = reason ?: "Invalid address."; return@setOnClickListener }
            store.backendUrl = normalized
            status.text = "Pairing…"
            api.pair(code.text.toString().trim(), name.text.toString().trim()) { reply ->
                runOnUiThread {
                    val token = reply.json?.optString("deviceToken", "")
                    if (reply.code == 200 && !token.isNullOrEmpty()) { store.saveToken(token); showChat() }
                    else status.text = "Pairing failed (HTTP ${reply.code}): ${reply.json?.optString("error", "unknown error")}"
                }
            }
        }
        l.addView(url); l.addView(code); l.addView(name); l.addView(pairBtn); l.addView(status)
    }

    // ---------- chat ----------
    private fun showChat() {
        inChat = true
        val l = rootLayout()
        l.addView(label("RIO", 22f))
        val conn = label("Checking connection…", 13f, Color.rgb(160, 170, 180)); l.addView(conn)
        val log = label("", 15f); log.gravity = Gravity.START; l.addView(log)
        // restore persisted conversation history
        val hist = store.loadHistory()
        if (hist.isNotEmpty()) log.text = hist.joinToString("\n\n") { line ->
            val p = line.split("\t", limit = 2); "${p[0]}: ${p.getOrElse(1) { "" }}"
        }
        val inp = input("Message RIO…"); l.addView(inp)
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val sendBtn = button("Send")
        val micBtn = button("🎤 Talk", Color.rgb(31, 111, 235))
        val speakBtn = button("🔊 Speak", Color.rgb(110, 118, 129))
        val statusBtn = button("Status & Safety", Color.rgb(110, 118, 129))
        row.addView(sendBtn); row.addView(micBtn); row.addView(speakBtn); l.addView(row); l.addView(statusBtn)

        fun appendLog(line: String) { log.text = if (log.text.isNullOrEmpty()) line else "${log.text}\n\n$line" }
        fun refreshConn() { api.state { r -> runOnUiThread {
            conn.text = when {
                r.code == 200 -> "● Connected as ${r.json?.optString("device")} · emergency stop: ${if (r.json?.optJSONObject("safety")?.optBoolean("stopped") == true) "ACTIVE" else "clear"}"
                r.code == 401 -> "● Session invalid or revoked — forget this device from Status & Safety and pair again."
                else -> "● Backend unreachable (HTTP ${r.code}). ${r.json?.optString("error", "")} Check the address in Status & Safety and that the desktop RIO is running."
            }
        } } }
        resumeRefresh = { refreshConn() }

        fun doSend(text: String) {
            if (text.isBlank()) return
            stopPlayback()
            appendLog("You: $text"); store.appendHistory("You", text)
            appendLog("RIO: working…")
            api.message(text) { r -> runOnUiThread {
                val detail = r.json?.optString("detail", "") ?: ""
                val st = r.json?.optString("status", "HTTP ${r.code}") ?: ""
                val err = r.json?.optString("error", "") ?: ""
                log.text = log.text.toString().removeSuffix("RIO: working…").trimEnd()
                if (r.code == 200) {
                    lastReply = detail
                    appendLog("RIO ($st): $detail"); store.appendHistory("RIO", detail)
                } else {
                    appendLog("⚠️ Message failed (HTTP ${r.code})${if (err.isNotBlank()) ": $err" else ""}. Nothing was executed. Check the connection and try again.")
                }
                refreshConn()
            } }
        }
        sendBtn.setOnClickListener { val t = inp.text.toString(); inp.setText(""); doSend(t) }

        micBtn.setOnClickListener {
            if (recording) { stopRecordingAndTranscribe(micBtn, { t -> doSend(t) }, { e -> appendLog("🎤 $e") }); return@setOnClickListener }
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 7); return@setOnClickListener
            }
            startRecording(micBtn)
        }

        speakBtn.setOnClickListener {
            if (player?.isPlaying == true || tts?.isSpeaking == true) { stopPlayback(); speakBtn.text = "🔊 Speak"; appendLog("🔊 Speech stopped."); return@setOnClickListener }
            if (lastReply.isBlank()) { appendLog("🔊 Nothing to speak yet — send a message first."); return@setOnClickListener }
            speakBtn.text = "⏳ Voice…"
            val toSpeak = lastReply.take(480)
            if (lastReply.length > 480) appendLog("🔊 (Spoken version shortened — the full reply is in the chat above.)")
            api.speak(toSpeak) { r -> runOnUiThread {
                val b64 = r.json?.optString("audioBase64", "") ?: ""
                if (r.code == 200 && b64.isNotEmpty()) {
                    val engine = r.json?.optString("engine", "backend voice") ?: "backend voice"
                    playWav(Base64.decode(b64, Base64.DEFAULT), speakBtn)
                    appendLog("🔊 Speaking with RIO's backend voice ($engine). Tap Speak again to stop.")
                } else {
                    val why = r.json?.optString("error", "HTTP ${r.code}") ?: "HTTP ${r.code}"
                    appendLog("🔊 Backend voice unavailable ($why) — using this phone's device voice instead.")
                    tts?.speak(toSpeak, TextToSpeech.QUEUE_FLUSH, null, "rio")
                    speakBtn.text = "🔊 Speak"
                }
            } }
        }
        statusBtn.setOnClickListener { inChat = false; showStatus() }
        refreshConn()
    }

    // ---------- recording (AudioRecord -> 16 kHz WAV -> backend whisper) ----------
    private fun startRecording(micBtn: Button) {
        val minBuf = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (minBuf <= 0) { return }
        val rec = try { AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minBuf, 32000)) }
                  catch (e: SecurityException) { return }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return }
        pcm.reset(); recording = true; micBtn.text = "⏹ Stop & Send"
        recordThread = thread {
            rec.startRecording()
            val buf = ByteArray(3200)
            val start = System.currentTimeMillis()
            while (recording && System.currentTimeMillis() - start < 30000) {
                val n = rec.read(buf, 0, buf.size)
                if (n > 0) pcm.write(buf, 0, n)
            }
            try { rec.stop() } catch (_: Exception) { }
            rec.release()
        }
    }

    private fun stopRecording() { recording = false; recordThread?.join(300); recordThread = null }

    private fun stopRecordingAndTranscribe(micBtn: Button, onText: (String) -> Unit, onNote: (String) -> Unit) {
        stopRecording(); micBtn.text = "🎤 Talk"
        val data = pcm.toByteArray()
        if (data.size < 3200) { onNote("Recording was too short — hold a little longer and try again. Nothing was sent."); return }
        val wav = encodeWav(data, 16000)
        onNote("Transcribing on the RIO backend…")
        api.transcribe(Base64.encodeToString(wav, Base64.NO_WRAP)) { r -> runOnUiThread {
            val text = r.json?.optString("text", "") ?: ""
            if (r.code == 200 && text.isNotBlank()) onText(text)
            else onNote("Voice error (HTTP ${r.code}): ${r.json?.optString("error", "transcription failed")} — nothing was sent. Type instead, or try again.")
        } }
    }

    private fun encodeWav(pcmData: ByteArray, sampleRate: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val byteRate = sampleRate * 2
        fun w32(v: Int) { out.write(v and 0xff); out.write((v shr 8) and 0xff); out.write((v shr 16) and 0xff); out.write((v shr 24) and 0xff) }
        fun w16(v: Int) { out.write(v and 0xff); out.write((v shr 8) and 0xff) }
        out.write("RIFF".toByteArray()); w32(36 + pcmData.size); out.write("WAVE".toByteArray())
        out.write("fmt ".toByteArray()); w32(16); w16(1); w16(1); w32(sampleRate); w32(byteRate); w16(2); w16(16)
        out.write("data".toByteArray()); w32(pcmData.size); out.write(pcmData)
        return out.toByteArray()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 7) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                val permanent = !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)
                val msg = if (permanent)
                    "Microphone permission is off. Enable it in Android Settings → Apps → RIO Companion → Permissions → Microphone, or just type your messages."
                else
                    "Microphone permission denied — tap Talk again and allow it, or type your message instead."
                android.widget.Toast.makeText(this, msg, android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }

    // ---------- playback ----------
    private fun playWav(bytes: ByteArray, speakBtn: Button) {
        try {
            stopPlayback()
            val f = File(cacheDir, "rio_reply.wav"); f.writeBytes(bytes)
            player = MediaPlayer().apply {
                setDataSource(f.absolutePath)
                setOnCompletionListener { speakBtn.text = "🔊 Speak" }
                setOnErrorListener { _, _, _ -> speakBtn.text = "🔊 Speak"; true }
                prepare(); start()
            }
            speakBtn.text = "⏹ Stop voice"
        } catch (e: Exception) { speakBtn.text = "🔊 Speak" }
    }

    private fun stopPlayback() {
        try { player?.stop() } catch (_: Exception) { }
        player?.release(); player = null
        tts?.stop()
    }

    // ---------- status & safety + settings ----------
    private fun showStatus() {
        val l = rootLayout()
        l.addView(label("Status & Safety", 22f))
        val info = label("Loading…", 15f); l.addView(info)
        fun loadState() { api.state { r -> runOnUiThread {
            if (r.code != 200) { info.text = "Backend state unavailable (HTTP ${r.code})${r.json?.optString("error", "")?.let { if (it.isNotBlank()) ": $it" else "" }}."; return@runOnUiThread }
            val safety = r.json?.optJSONObject("safety")
            val tasks = r.json?.optJSONArray("tasks")
            val sb = StringBuilder()
            sb.append("Device: ${r.json?.optString("device")}\n")
            sb.append("Backend: ${store.backendUrl}\n")
            sb.append("Emergency stop: ${if (safety?.optBoolean("stopped") == true) "ACTIVE (since ${safety.optString("since")})" else "clear"}\n\nRecent tasks:\n")
            if (tasks != null) for (i in 0 until tasks.length()) { val t = tasks.getJSONObject(i)
                val flag = if (t.optString("status") == "Awaiting Approval") " ⏳ (awaiting OWNER approval — companions cannot approve)" else ""
                sb.append("• ${t.optString("status")} — ${t.optString("input").take(60)}$flag\n") }
            sb.append("\nApproving tasks and resuming after a stop are owner-only actions in the desktop Command Center.")
            info.text = sb.toString()
        } } }
        loadState()

        l.addView(label("\nServer settings", 18f))
        val url = input("Backend URL").apply { setText(store.backendUrl ?: "") }; l.addView(url)
        val setStatus = label("", 13f, Color.rgb(248, 113, 113)); l.addView(setStatus)
        val saveBtn = button("Save server address", Color.rgb(31, 111, 235))
        saveBtn.setOnClickListener {
            val normalized = UrlPolicy.normalize(url.text.toString())
            val reason = UrlPolicy.rejectionReason(url.text.toString())
            if (normalized == null || reason != null) { setStatus.text = reason ?: "Invalid address."; return@setOnClickListener }
            store.backendUrl = normalized; setStatus.setTextColor(Color.rgb(126, 231, 135)); setStatus.text = "Saved. Your pairing stays valid for the same backend."
            loadState()
        }
        l.addView(saveBtn)

        val stopBtn = button("🛑 EMERGENCY STOP", Color.rgb(185, 28, 28))
        stopBtn.setOnClickListener { stopPlayback(); stopRecording(); api.emergencyStop { r -> runOnUiThread { info.text = if (r.code == 200) "Emergency stop ENGAGED. All RIO execution is halted (including voice) until the owner resumes it on the desktop." else "Stop request failed (HTTP ${r.code})." } } }
        val clearBtn = button("Clear conversation history", Color.rgb(110, 118, 129))
        clearBtn.setOnClickListener { store.clearHistory(); info.text = "Conversation history cleared from this phone." }
        val forgetBtn = button("Forget this device (this phone only)", Color.rgb(110, 118, 129))
        forgetBtn.setOnClickListener { stopPlayback(); store.clear(); showPairing() }
        l.addView(stopBtn); l.addView(clearBtn); l.addView(forgetBtn)
        l.addView(label("Forgetting removes the token from this phone. For immediate server-side revocation, the owner revokes this device in the desktop Command Center.", 12f, Color.rgb(160, 170, 180)))
        val backBtn = button("Back to chat", Color.rgb(31, 111, 235)); backBtn.setOnClickListener { showChat() }
        l.addView(backBtn)
    }
}
