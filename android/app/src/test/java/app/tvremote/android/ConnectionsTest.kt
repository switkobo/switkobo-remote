package app.tvremote.android

import org.junit.Assert.*
import org.junit.Test

class ConnectionsTest {
    private val key = "ab".repeat(32)

    @Test fun validatesTvAddressesAndWakeAddresses() {
        assertTrue(privateAddress("172.31.0.2"))
        assertFalse(privateAddress("172.32.0.2"))
        assertFalse(privateAddress("192.168.00.2"))
        assertFalse(privateAddress("192.168.0.255"))
        assertEquals("12:34:56:AB:CD:EF", normalizeMac("12-34-56-ab-cd-ef"))
        assertNull(normalizeMac("01:00:5e:00:00:01"))
    }

    @Test fun acceptsSharedHttpsVideoLinksAndRejectsPrivateCredentials() {
        assertEquals("https://video.example/test.m3u8?quality=720",
            sharedVideo("Video title\nhttps://video.example/test.m3u8?quality=720"))
        assertNull(sharedVideo("http://video.example/test"))
        assertNull(sharedVideo("https://192.168.0.151:48766/#access=$key"))
        assertNull(sharedVideo("https://user:password@video.example/test"))
    }
}
