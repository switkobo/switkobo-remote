package app.tvremote.android

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.FormBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal class YoutubeError(message: String) : IOException(message)
internal data class YoutubeReply(val code: Int, val body: String)
internal data class YoutubeEvent(val id: Long, val name: String, val arguments: JSONArray)

internal fun youtubePairingCode(value: String): String? = value.replace(Regex("[\\s-]"), "")
    .takeIf { it.matches(Regex("[0-9]{12}")) }

internal fun youtubeSearchCommands(value: String): List<Map<String, String>> {
    val text = value.trim()
    require(text.isNotEmpty() && text.length <= 2000)
    return listOf(
        mapOf("status" to "INITIATED"),
        mapOf("status" to "UPDATED", "text" to text),
        mapOf("status" to "COMPLETED", "text" to text),
    )
}

// BrowserChannel uses length-prefixed JSON frames, not one JSON response.
internal fun youtubeEvents(body: String): List<YoutubeEvent> {
    require(body.length <= 1_048_576)
    val result = mutableListOf<YoutubeEvent>()
    var offset = 0
    while (offset < body.length) {
        while (offset < body.length && body[offset].isWhitespace()) offset++
        if (offset == body.length) break
        val line = body.indexOf('\n', offset)
        require(line > offset)
        val length = body.substring(offset, line).trim().toIntOrNull() ?: error("Invalid frame")
        require(length > 0 && length <= body.length - line - 1)
        val frame = JSONArray(body.substring(line + 1, line + 1 + length))
        for (index in 0 until frame.length()) {
            val event = frame.getJSONArray(index)
            val payload = event.getJSONArray(1)
            result += YoutubeEvent(event.getLong(0), payload.getString(0), payload)
        }
        offset = line + 1 + length
    }
    return result
}

internal fun youtubeCommandForm(offset: Int, values: Map<String, String>): Map<String, String> =
    mapOf("count" to "1", "ofs" to offset.toString(), "req0__sc" to "voiceCommand") +
        values.mapKeys { "req0_${it.key}" }

internal fun interface YoutubeTransport {
    suspend fun post(path: String, form: Map<String, String>, query: Map<String, String>): YoutubeReply
    suspend fun poll(query: Map<String, String>): YoutubeReply = awaitCancellation()
}

private class YoutubeHttp : YoutubeTransport {
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .callTimeout(15, TimeUnit.SECONDS).build()
    private val pollClient = client.newBuilder()
        .readTimeout(70, TimeUnit.SECONDS).callTimeout(70, TimeUnit.SECONDS).build()

    override suspend fun post(path: String, form: Map<String, String>, query: Map<String, String>): YoutubeReply {
        // No page-supplied hosts, URLs, cookies or Google Account credentials.
        require(path in setOf("/pairing/get_screen", "/pairing/get_lounge_token_batch",
            "/pairing/get_screen_availability", "/bc/bind"))
        val url = ("https://www.youtube.com/api/lounge$path").toHttpUrl().newBuilder().apply {
            query.forEach { (key, value) -> addQueryParameter(key, value) }
        }.build()
        val request = Request.Builder().url(url).post(FormBody.Builder().apply {
            form.forEach { (key, value) -> add(key, value) }
        }.build()).build()
        return execute(request)
    }

    override suspend fun poll(query: Map<String, String>): YoutubeReply {
        val url = "https://www.youtube.com/api/lounge/bc/bind".toHttpUrl().newBuilder().apply {
            (query + mapOf("RID" to "rpc", "CI" to "1", "TYPE" to "xmlhttp")).forEach { (key, value) -> addQueryParameter(key, value) }
        }.build()
        return execute(Request.Builder().url(url).get().build(), polling = true)
    }

    private suspend fun execute(request: Request, polling: Boolean = false): YoutubeReply {
        return suspendCancellableCoroutine { continuation ->
            val call = (if (polling) pollClient else client).newCall(request)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (continuation.isActive) continuation.resumeWithException(
                        YoutubeError("Couldn’t reach YouTube. Check your internet connection and try again."))
                }
                override fun onResponse(call: Call, response: Response) {
                    try {
                        val reply = response.use {
                            val source = it.body?.source() ?: throw IOException("Empty response")
                            if (source.request(1_048_577)) throw IOException("Response too large")
                            YoutubeReply(it.code, source.readUtf8())
                        }
                        if (continuation.isActive) continuation.resume(reply)
                    } catch (_: IOException) {
                        if (continuation.isActive) continuation.resumeWithException(
                            YoutubeError("YouTube’s connection was interrupted. Check the TV before trying again."))
                    }
                }
            })
        }
    }
}

/** Own phone-to-YouTube connection. Samsung's SendInputString is not used here. */
internal class YoutubeRemote(
    private val transport: YoutubeTransport = YoutubeHttp(),
    private val wait: suspend (Long) -> Unit = { delay(it) },
    private val scope: CoroutineScope,
    private val deviceId: String = UUID.randomUUID().toString(),
) {
    private class Session(val screenId: String, val query: Map<String, String>, var aid: Long) {
        var offset = 1
        var rid = 2
        var following: Job? = null
    }
    private var session: Session? = null
    private var active = true

    fun setActive(value: Boolean) {
        active = value
        val current = session ?: return
        if (value) follow(current) else current.following?.cancel()
    }

    fun close() { session?.let(::retire) }

    private fun retire(current: Session) {
        current.following?.cancel()
        if (session === current) session = null
    }

    private fun query(current: Session) = current.query + ("AID" to current.aid.toString())

    private fun follow(current: Session) {
        if (!active || current.following?.isActive == true) return
        current.following = scope.launch {
            var failures = 0
            while (active && session === current) {
                try {
                    val reply = transport.poll(query(current))
                    if (reply.code in setOf(400, 401, 403, 410)) { retire(current); return@launch }
                    checkReply(reply)
                    val events = youtubeEvents(reply.body)
                    failures = 0
                    for (event in events) {
                        current.aid = maxOf(current.aid, event.id)
                        if (event.name in setOf("loungeScreenDisconnected", "stop", "error")) {
                            retire(current)
                            return@launch
                        }
                    }
                    delay(1000)
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) {
                    if (++failures >= 3) { retire(current); return@launch }
                    delay(failures * 1000L)
                }
            }
        }
    }

    suspend fun pair(value: String): String {
        val code = youtubePairingCode(value)
            ?: throw YoutubeError("Enter the 12-digit TV code shown in YouTube’s settings.")
        val reply = transport.post("/pairing/get_screen", mapOf("pairing_code" to code), emptyMap())
        if (reply.code in setOf(400, 404)) throw YoutubeError("That TV code wasn’t accepted. Check the code in YouTube and try again.")
        val data = json(reply).optJSONObject("screen")
        val id = data?.optString("screenId")?.takeIf { it.isNotBlank() && it.length <= 512 }
            ?: throw YoutubeError("YouTube didn’t return a TV connection. Open Link with TV code and try again.")
        close()
        return id
    }

    private suspend fun connect(screenId: String): Session {
        val tokens = json(transport.post("/pairing/get_lounge_token_batch", mapOf("screen_ids" to screenId), emptyMap()))
        val screens = tokens.optJSONArray("screens")
        val screen = (0 until (screens?.length() ?: 0)).mapNotNull { screens?.optJSONObject(it) }
            .firstOrNull { it.optString("screenId") == screenId }
        val token = screen?.optString("loungeToken")?.takeIf { it.isNotBlank() }
            ?: throw YoutubeError("YouTube’s link has expired. Unlink YouTube here, then link it with a new TV code.")
        val availability = json(transport.post("/pairing/get_screen_availability", mapOf("lounge_token" to token), emptyMap()))
            .optJSONArray("screens")
        if ((0 until (availability?.length() ?: 0)).none { availability?.optJSONObject(it)?.optString("status") == "online" })
            throw YoutubeError("Open YouTube on the TV, then try searching again.")

        val handshake = transport.post("/bc/bind", mapOf("app" to "web", "mdx-version" to "3",
            "name" to "TV Remote", "id" to deviceId, "device" to "REMOTE_CONTROL",
            "capabilities" to "que,dsdtr,atp,vsp", "magnaKey" to "cloudPairedDevice",
            "ui" to "false", "theme" to "cl", "loungeIdToken" to token),
            mapOf("RID" to "1", "VER" to "8", "CVER" to "1"))
        checkReply(handshake)
        val events = try { youtubeEvents(handshake.body) } catch (_: Exception) {
            throw YoutubeError("YouTube returned an invalid connection. Open YouTube on the TV and try again.")
        }
        val sid = events.firstOrNull { it.name == "c" }?.arguments?.optString(1).orEmpty()
        val gsession = events.firstOrNull { it.name == "S" }?.arguments?.optString(1).orEmpty()
        if (sid.isBlank() || gsession.isBlank()) throw YoutubeError("YouTube couldn’t open a remote connection. Try linking it again.")
        val query = mapOf("name" to "TV Remote", "loungeIdToken" to token, "SID" to sid,
            "gsessionid" to gsession, "device" to "REMOTE_CONTROL",
            "app" to "youtube-desktop", "VER" to "8", "v" to "2")
        return Session(screenId, query, events.last().id).also { session = it; follow(it) }
    }

    suspend fun search(screenId: String, text: String) {
        val commands = youtubeSearchCommands(text)
        if (session?.screenId != screenId) close()
        val current = session ?: connect(screenId)
        var initiated = false
        try {
            commands.forEachIndexed { index, values ->
                if (session !== current) throw YoutubeError("YouTube’s connection closed. Check the TV and try again.")
                val reply = transport.post("/bc/bind", youtubeCommandForm(current.offset++, values),
                    query(current) + ("RID" to (current.rid++).toString()))
                if (reply.code in setOf(400, 401, 403, 410)) retire(current)
                checkReply(reply)
                initiated = true
                // Let the receiver mount its search overlay before updating/completing it.
                if (index < 2) wait(if (index == 0) 900 else 400)
            }
        } catch (error: Exception) {
            // A timeout can happen after delivery. Never replay the query automatically.
            if (initiated && error !is kotlinx.coroutines.CancellationException)
                throw YoutubeError("Search was interrupted. Check YouTube on the TV before trying again.")
            throw error
        }
    }

    private fun checkReply(reply: YoutubeReply) {
        if (reply.code !in 200..299) throw YoutubeError(
            if (reply.code in setOf(400, 401, 403, 410)) "YouTube’s connection expired. Open YouTube on the TV and try again."
            else "YouTube couldn’t complete the request. Try again shortly.")
    }

    private fun json(reply: YoutubeReply): JSONObject {
        checkReply(reply)
        return try { JSONObject(reply.body) } catch (_: Exception) {
            throw YoutubeError("YouTube returned an unexpected response. Try again shortly.")
        }
    }
}
