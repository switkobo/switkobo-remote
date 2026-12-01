package app.tvremote.android

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class YoutubeRemoteTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val remotes = mutableListOf<YoutubeRemote>()
    private fun remote(transport: YoutubeTransport, wait: suspend (Long) -> Unit = {}): YoutubeRemote =
        YoutubeRemote(transport, wait, scope, "test-device").also { remotes += it }
    @After fun close() { remotes.forEach { it.close() }; scope.cancel() }
    private data class Sent(val path: String, val form: Map<String, String>, val query: Map<String, String>)
    private val frames = listOf(
        "[[0,[\"c\",\"session-id\",\"\",8]],[1,[\"S\",\"gsession-id\"]]]",
        "[[2,[\"loungeStatus\",{\"devices\":\"[]\"}]]]",
    ).joinToString("") { "${it.length}\n$it\n" }

    private class Fake(private val reply: (Sent) -> YoutubeReply) : YoutubeTransport {
        val sent = mutableListOf<Sent>()
        var polling = 0
        var pollCanceled = 0
        var pollReply: CompletableDeferred<YoutubeReply>? = null
        override suspend fun post(path: String, form: Map<String, String>, query: Map<String, String>): YoutubeReply {
            val request = Sent(path, form, query)
            sent += request
            return reply(request)
        }
        override suspend fun poll(query: Map<String, String>): YoutubeReply {
            polling++
            try { return pollReply?.await() ?: awaitCancellation() }
            finally { pollCanceled++ }
        }
    }

    private fun response(request: Sent): YoutubeReply = when (request.path) {
        "/pairing/get_screen" -> YoutubeReply(200, """{"screen":{"screenId":"my-tv"}}""")
        "/pairing/get_lounge_token_batch" -> YoutubeReply(200, """{"screens":[{"screenId":"my-tv","loungeToken":"private-token"}]}""")
        "/pairing/get_screen_availability" -> YoutubeReply(200, """{"screens":[{"status":"online"}]}""")
        else -> YoutubeReply(200, if (request.form["device"] == "REMOTE_CONTROL") frames else "6\n[1,1,0]")
    }

    @Test fun pairsWithTvCodeAndRejectsAccountSignInCodes() = runBlocking {
        val transport = Fake(::response)
        val remote = remote(transport)
        assertEquals("my-tv", remote.pair("123 456 789 012"))
        assertEquals("/pairing/get_screen", transport.sent.single().path)
        assertEquals("123456789012", transport.sent.single().form["pairing_code"])
        assertNull(youtubePairingCode("ABC-DEF-GHIJ"))
        assertNull(youtubePairingCode("123456"))
        assertNull(youtubePairingCode("hello123456789012"))
        try { remote.pair("123456"); fail("Short code accepted") } catch (_: YoutubeError) { }
        assertEquals(1, transport.sent.size)
    }

    @Test fun parsesMultipleBrowserChannelFramesAndRejectsTruncation() {
        val events = youtubeEvents(frames)
        assertEquals(listOf("c", "S", "loungeStatus"), events.map { it.name })
        assertEquals(2L, events.last().id)
        for (bad in listOf("999\n[]", "-2\n[]", "not json", "2\n{}")) {
            try { youtubeEvents(bad); fail("Malformed frame accepted") } catch (_: Exception) { }
        }
    }

    @Test fun sendsUnicodeAndPunctuationWithoutTreatingItAsFormFields() = runBlocking {
        val transport = Fake(::response)
        val waits = mutableListOf<Long>()
        remote(transport, { waits += it }).search("my-tv", "  Beyoncé & jazz = 100% 🎵  ")
        val commands = transport.sent.filter { it.form["req0__sc"] == "voiceCommand" }
        assertEquals(listOf("INITIATED", "UPDATED", "COMPLETED"), commands.map { it.form["req0_status"] })
        assertEquals("Beyoncé & jazz = 100% 🎵", commands.last().form["req0_text"])
        assertEquals(listOf("1", "2", "3"), commands.map { it.form["ofs"] })
        assertEquals(listOf("2", "3", "4"), commands.map { it.query["RID"] })
        assertTrue(commands.all { it.query["SID"] == "session-id" && it.query["gsessionid"] == "gsession-id" && it.query["AID"] == "2" })
        assertEquals(listOf(900L, 400L), waits)
        assertTrue(transport.sent.none { it.form["TYPE"] == "terminate" })
        assertTrue(transport.sent.none { it.form.values.contains("forceDisconnect") || it.form.values.contains("stopVideo") })
    }

    @Test fun doesNotSendSearchWhenYouTubeIsClosed() = runBlocking {
        val transport = Fake { if (it.path.endsWith("availability"))
            YoutubeReply(200, """{"screens":[{"status":"offline"}]}""") else response(it) }
        try { remote(transport).search("my-tv", "test"); fail("Offline screen accepted") }
        catch (error: YoutubeError) { assertTrue(error.message!!.contains("Open YouTube")) }
        assertFalse(transport.sent.any { it.path == "/bc/bind" })
    }

    @Test fun doesNotAutomaticallyRetryAnAmbiguousPartialSearch() = runBlocking {
        val transport = Fake { if (it.form["req0_status"] == "UPDATED") YoutubeReply(503, "private server details") else response(it) }
        try { remote(transport).search("my-tv", "test"); fail("Failure ignored") }
        catch (error: YoutubeError) {
            assertTrue(error.message!!.contains("Check YouTube"))
            assertFalse(error.message!!.contains("private"))
        }
        assertEquals(listOf("INITIATED", "UPDATED"), transport.sent.mapNotNull { it.form["req0_status"] })
        assertTrue(transport.sent.none { it.form["TYPE"] == "terminate" })
    }

    @Test fun preservesCancellationInsteadOfClaimingSuccess() = runBlocking {
        val transport = Fake(::response)
        try {
            remote(transport, { throw CancellationException("closed") }).search("my-tv", "test")
            fail("Cancellation ignored")
        } catch (_: CancellationException) { }
        assertEquals(listOf("INITIATED"), transport.sent.mapNotNull { it.form["req0_status"] })
    }

    @Test fun invalidSessionAndExpiredLinkNeverSendSearch() = runBlocking {
        for (broken in listOf("token", "handshake")) {
            val transport = Fake {
                when {
                    broken == "token" && it.path.endsWith("get_lounge_token_batch") -> YoutubeReply(200, """{"screens":[]}""")
                    broken == "handshake" && it.form["device"] == "REMOTE_CONTROL" -> YoutubeReply(200, "3\n[0]")
                    else -> response(it)
                }
            }
            try { remote(transport).search("my-tv", "test"); fail("Bad session accepted") }
            catch (_: YoutubeError) { }
            assertFalse(transport.sent.any { it.form["req0__sc"] == "voiceCommand" })
        }
    }

    @Test fun repeatedSearchesReuseOneSessionAndIncreaseOffsets() = runBlocking {
        val transport = Fake(::response)
        val remote = remote(transport)
        remote.search("my-tv", "first query")
        remote.search("my-tv", "second query")
        assertEquals(1, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
        assertEquals(1, transport.sent.count { it.path.endsWith("get_lounge_token_batch") })
        val commands = transport.sent.filter { it.form["req0__sc"] == "voiceCommand" }
        assertEquals((1..6).map(Int::toString), commands.map { it.form["ofs"] })
        assertEquals((2..7).map(Int::toString), commands.map { it.query["RID"] })
        assertEquals("second query", commands.last().form["req0_text"])
        assertEquals(1, transport.polling)
        assertTrue(transport.sent.none { it.form["TYPE"] == "terminate" })
    }

    @Test fun backgroundPausesPollingAndForegroundReusesTheSession() = runBlocking {
        val transport = Fake(::response)
        val remote = remote(transport)
        remote.search("my-tv", "first query")
        remote.setActive(false)
        assertEquals(1, transport.pollCanceled)
        remote.setActive(true)
        remote.search("my-tv", "spoken query")
        assertEquals(2, transport.polling)
        assertEquals(1, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
        assertTrue(transport.sent.none { it.form["TYPE"] == "terminate" })
    }

    @Test fun receiverAcknowledgementsCarryForwardIntoTheNextSearch() = runBlocking {
        val transport = Fake(::response)
        val pending = CompletableDeferred<YoutubeReply>()
        transport.pollReply = pending
        val remote = remote(transport)
        remote.search("my-tv", "first query")
        val event = """[[15,["noop"]]]"""
        transport.pollReply = null
        pending.complete(YoutubeReply(200, "${event.length}\n$event"))
        remote.search("my-tv", "second query")
        val commands = transport.sent.filter { it.form["req0__sc"] == "voiceCommand" }
        assertTrue(commands.takeLast(3).all { it.query["AID"] == "15" })
        assertEquals(1, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
    }

    @Test fun changingTvClosesOldSessionBeforeAnotherSearch() = runBlocking {
        val transport = Fake { request ->
            if (request.path.endsWith("get_lounge_token_batch")) YoutubeReply(200,
                """{"screens":[{"screenId":"${request.form["screen_ids"]}","loungeToken":"private-token"}]}""")
            else response(request)
        }
        val remote = remote(transport)
        remote.search("my-tv", "first query")
        remote.search("another-tv", "second query")
        assertEquals(2, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
        assertEquals(1, transport.pollCanceled)
    }

    @Test fun anExpiredSessionIsNotReopenedUntilAnExplicitSearch() = runBlocking {
        var reject = false
        val transport = Fake { if (reject && it.form["req0_status"] == "INITIATED") YoutubeReply(400, "Unknown SID") else response(it) }
        val remote = remote(transport)
        remote.search("my-tv", "first query")
        reject = true
        try { remote.search("my-tv", "second query"); fail("Expired session accepted") } catch (_: YoutubeError) { }
        assertEquals(1, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
        reject = false
        remote.search("my-tv", "third query")
        assertEquals(2, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
    }

    @Test fun receiverDisconnectDoesNotAutomaticallyReconnect() = runBlocking {
        val transport = Fake(::response)
        val pending = CompletableDeferred<YoutubeReply>()
        transport.pollReply = pending
        val remote = remote(transport)
        remote.search("my-tv", "first query")
        val event = """[[10,["loungeScreenDisconnected"]]]"""
        transport.pollReply = null
        pending.complete(YoutubeReply(200, "${event.length}\n$event"))
        assertEquals(1, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
        remote.search("my-tv", "second query")
        assertEquals(2, transport.sent.count { it.form["device"] == "REMOTE_CONTROL" })
    }
}
