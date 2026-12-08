package com.jarvis.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** UrlPolicy: HTTPS anywhere; HTTP only on trusted local addresses. */
class UrlPolicyTest {
    @Test fun httpsRemoteAllowed() {
        assertNull(UrlPolicy.rejectionReason("https://rio.example.com"))
        assertNull(UrlPolicy.rejectionReason("https://rio.example.com:8443"))
    }
    @Test fun httpRemoteRejected() {
        val r = UrlPolicy.rejectionReason("http://rio.example.com:4177")
        assertNotNull(r); assertTrue(r!!.contains("HTTPS"))
        assertNotNull(UrlPolicy.rejectionReason("http://8.8.8.8:4177"))
    }
    @Test fun httpLocalAllowed() {
        assertNull(UrlPolicy.rejectionReason("http://192.168.1.10:4177"))
        assertNull(UrlPolicy.rejectionReason("http://10.0.0.5:4177"))
        assertNull(UrlPolicy.rejectionReason("http://172.16.4.2:4177"))
        assertNull(UrlPolicy.rejectionReason("http://localhost:4177"))
        assertNull(UrlPolicy.rejectionReason("http://desktop.local:4177"))
        assertNull(UrlPolicy.rejectionReason("http://127.0.0.1:4177"))
    }
    @Test fun http172PublicRejected() {
        assertNotNull(UrlPolicy.rejectionReason("http://172.32.0.1:4177"))
    }
    @Test fun garbageRejected() {
        assertNotNull(UrlPolicy.rejectionReason(""))
        assertNotNull(UrlPolicy.rejectionReason("not a url"))
        assertNotNull(UrlPolicy.rejectionReason("ftp://192.168.1.10"))
    }
    @Test fun normalizeTrimsSlash() {
        assertEquals("http://192.168.1.10:4177", UrlPolicy.normalize("  http://192.168.1.10:4177/ "))
    }
}
