package app.tvremote.android

import okhttp3.Protocol
import org.junit.Assert.*
import org.junit.Test
import java.net.SocketTimeoutException
import java.net.UnknownHostException

class PlaybackPageRequestTest {
    @Test fun retriesATimedOutPageOnceWithCompatibleTransport() {
        var attempts = 0
        var notices = 0
        val page = sourcePageRequest(true, retrying = { notices++ }) { client ->
            attempts++
            if (attempts == 1) throw SocketTimeoutException("body stalled")
            assertEquals(listOf(Protocol.HTTP_1_1), client.protocols)
            assertSame(publicNetwork.dns, client.dns)
            assertSame(publicNetwork.sslSocketFactory, client.sslSocketFactory)
            "page"
        }
        assertEquals("page", page)
        assertEquals(2, attempts)
        assertEquals(1, notices)
    }

    @Test fun leavesSuccessfulRequestsAndHttpErrorsAlone() {
        for (status in listOf(200, 403, 404, 503)) {
            var attempts = 0
            assertEquals(status, sourcePageRequest(true, retrying = { fail("Unexpected retry") }) {
                attempts++; status
            })
            assertEquals(1, attempts)
        }
    }

    @Test fun neverRetriesBlockedDestinationsOrOtherRequestTypes() {
        var attempts = 0
        assertThrows(UnknownHostException::class.java) {
            sourcePageRequest(true) { attempts++; throw UnknownHostException("Private network destination") }
        }
        assertEquals(1, attempts)
        attempts = 0
        assertThrows(SocketTimeoutException::class.java) {
            sourcePageRequest(false) { attempts++; throw SocketTimeoutException() }
        }
        assertEquals(1, attempts)
    }

    @Test fun cancellationPreventsTheRetryAndASecondTimeoutStops() {
        var attempts = 0
        assertThrows(SocketTimeoutException::class.java) {
            sourcePageRequest(true, alive = { false }) { attempts++; throw SocketTimeoutException() }
        }
        assertEquals(1, attempts)
        attempts = 0
        val second = SocketTimeoutException("second attempt")
        val error = assertThrows(SocketTimeoutException::class.java) {
            sourcePageRequest(true) {
                attempts++
                throw if (attempts == 1) SocketTimeoutException("first attempt") else second
            }
        }
        assertSame(second, error)
        assertEquals(2, attempts)
    }
}
