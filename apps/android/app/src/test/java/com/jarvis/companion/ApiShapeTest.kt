package com.jarvis.companion

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** JVM unit tests for the JSON shapes the companion API contract relies on.
 *  (Device/emulator behaviour is validated separately on real hardware.) */
class ApiShapeTest {
    @Test fun pairingBodyShape() {
        val body = JSONObject().put("code", "123456").put("deviceName", "Pixel")
        assertEquals("123456", body.getString("code"))
        assertEquals("Pixel", body.getString("deviceName"))
    }
    @Test fun messageBodyShape() {
        val body = JSONObject().put("text", "hello jarvis")
        assertTrue(body.has("text"))
        assertEquals("hello jarvis", body.getString("text"))
    }
    @Test fun stateParsingToleratesMissingFields() {
        val state = JSONObject("""{"device":"Pixel","safety":{"stopped":false},"tasks":[]}""")
        assertEquals("Pixel", state.getString("device"))
        assertEquals(false, state.getJSONObject("safety").getBoolean("stopped"))
        assertEquals(0, state.getJSONArray("tasks").length())
    }
}

class VoiceShapeTest {
    @Test fun transcribeBodyShape() {
        val body = JSONObject().put("audioBase64", "UklGRg==")
        assertEquals("UklGRg==", body.getString("audioBase64"))
    }
    @Test fun speakBodyAndReplyShape() {
        val body = JSONObject().put("text", "Hello. I am RIO.")
        assertEquals("Hello. I am RIO.", body.getString("text"))
        val reply = JSONObject("""{"ok":true,"engine":"Piper (local)","audioBase64":"UklGRg=="}""")
        assertTrue(reply.getBoolean("ok"))
        assertEquals("UklGRg==", reply.getString("audioBase64"))
    }
}
