package com.jarvis.companion

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Stores the companion device token encrypted with an AndroidKeyStore
 * AES-GCM key that never leaves the device's secure hardware backing when
 * available. The plaintext token is never written to disk or logs.
 */
class SecureStore(context: Context) {
    private val prefs = context.getSharedPreferences("jarvis_secure", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
        )
        return gen.generateKey()
    }

    fun saveToken(token: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val ct = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
        prefs.edit()
            .putString("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .putString("ct", Base64.encodeToString(ct, Base64.NO_WRAP))
            .apply()
    }

    fun token(): String? {
        val iv = prefs.getString("iv", null) ?: return null
        val ct = prefs.getString("ct", null) ?: return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
        return String(cipher.doFinal(Base64.decode(ct, Base64.NO_WRAP)), Charsets.UTF_8)
    }

    fun clear() { prefs.edit().clear().apply() }

    var backendUrl: String?
        get() = prefs.getString("backend", null)
        set(v) { prefs.edit().putString("backend", v).apply() }

    // ---- Conversation history (app-private storage; not a credential) ----
    private val histPrefs = context.getSharedPreferences("rio_history", Context.MODE_PRIVATE)

    /** History entries as "who\ttext" lines, oldest first, capped at 200. */
    fun loadHistory(): List<String> {
        val raw = histPrefs.getString("lines", "") ?: ""
        return if (raw.isEmpty()) emptyList() else raw.split("\n").filter { it.isNotEmpty() }
    }

    fun appendHistory(who: String, text: String) {
        val lines = loadHistory().toMutableList()
        lines.add(who + "\t" + text.replace("\n", " "))
        while (lines.size > 200) lines.removeAt(0)
        histPrefs.edit().putString("lines", lines.joinToString("\n")).apply()
    }

    fun clearHistory() { histPrefs.edit().clear().apply() }

    companion object { private const val ALIAS = "jarvis_device_token_key" }
}
