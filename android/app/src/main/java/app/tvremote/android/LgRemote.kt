package app.tvremote.android

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.ConnectException
import java.net.Proxy
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext

internal class LgError(message: String) : Exception(message)
internal interface LgChannel { fun send(text: String): Boolean; fun close() }
internal data class LgEvents(val opened: (String?) -> Unit, val message: (String) -> Unit,
    val failed: (Boolean, Boolean) -> Unit, val closed: () -> Unit)
internal fun interface LgConnector { fun open(url: String, certificate: String?, events: LgEvents): LgChannel }

internal class LgWebSocket : LgConnector {
    override fun open(url: String, certificate: String?, events: LgEvents): LgChannel {
        val uri = java.net.URI(url)
        require(privateAddress(uri.host) && uri.scheme in listOf("ws", "wss"))
        val trust = TvCertificate(certificate)
        val builder = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
            .connectTimeout(6, TimeUnit.SECONDS).pingInterval(12, TimeUnit.SECONDS)
        if (uri.scheme == "wss") {
            val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
            builder.sslSocketFactory(tls.socketFactory, trust).hostnameVerifier { host, _ -> host == uri.host }
        }
        val client = builder.build()
        val socket = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { events.opened(trust.fingerprint) }
            override fun onMessage(webSocket: WebSocket, text: String) { if (text.length <= 1_048_576) events.message(text) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                events.failed(trust.changed, t is ConnectException || t is SocketTimeoutException)
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { events.closed() }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(code, null) }
        })
        return object : LgChannel {
            override fun send(text: String) = socket.queueSize() < 16384 && socket.send(text)
            override fun close() { socket.cancel(); client.connectionPool.evictAll(); client.dispatcher.executorService.shutdown() }
        }
    }
}

/** Own LAN connection; pairing credentials never leave the selected LG TV. */
internal class LgRemote(private val scope: CoroutineScope, private val connector: LgConnector = LgWebSocket(),
    private val save: (Pairing, Int) -> Unit, private val ready: () -> Unit,
    private val failure: (String, Boolean) -> Unit, private val apps: (List<TvApp>) -> Unit) {
    private var channel: LgChannel? = null
    private var pointer: LgChannel? = null
    private var openingInput: CompletableDeferred<LgChannel>? = null
    private val pending = LinkedHashMap<String, CompletableDeferred<JSONObject>>()
    private var deadline: Job? = null
    private var generation = 0L
    private var nextId = 0L
    private var connected = false
    private var secure = true
    private var address = ""
    private var fingerprint: String? = null
    private val controls = Mutex()
    private var queuedKeys = 0

    fun close() {
        generation++; connected = false; deadline?.cancel()
        pointer?.close(); pointer = null; channel?.close(); channel = null
        openingInput?.cancel(); openingInput = null
        pending.values.forEach { it.cancel() }; pending.clear()
    }

    fun connect(tv: TvProfile, saved: Pairing?, port: Int) {
        close(); address = tv.address; open(saved, port != 3000)
    }

    private fun open(saved: Pairing?, useTls: Boolean) {
        require(privateAddress(address))
        val epoch = generation
        secure = useTls
        var opened = false
        val port = if (secure) 3001 else 3000
        channel = connector.open("${if (secure) "wss" else "ws"}://$address:$port", saved?.certificate?.takeIf(String::isNotEmpty), LgEvents(
            opened = { certificate -> scope.launch {
                if (epoch != generation) return@launch
                opened = true; fingerprint = certificate
                channel?.send(lgRegistration(saved?.token).toString())
            } },
            message = { raw -> scope.launch { if (epoch == generation) receive(raw, saved, port) } },
            failed = { changed, legacy -> scope.launch {
                if (epoch != generation) return@launch
                if (secure && saved == null && !opened && legacy) { close(); open(null, false) }
                else failure(if (changed) "LG certificate changed. Verify the TV before forgetting its pairing."
                    else "Couldn’t reach LG. Check power, Wi-Fi and LG Connect Apps.", !changed && (saved != null || connected))
            } },
            closed = { scope.launch { if (epoch == generation) failure("LG connection closed.", saved != null || connected) } }
        ))
        deadline = scope.launch {
            delay(if (saved == null) 30_000 else 12_000)
            if (epoch == generation && !connected) failure("LG pairing timed out. Enable LG Connect Apps and select Yes or Allow on the TV.", saved != null)
        }
    }

    private fun receive(raw: String, saved: Pairing?, port: Int) {
        val message = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val type = message.optString("type")
        val id = message.optString("id")
        val payload = message.optJSONObject("payload") ?: JSONObject()
        if (type == "registered" && !connected) {
            val key = payload.optString("client-key")
            val cert = fingerprint ?: saved?.certificate.orEmpty()
            if (key.isBlank() || key.length > 4096 || (secure && cert.isBlank())) {
                failure("LG returned an invalid pairing. Connect again.", false); return
            }
            try { save(Pairing(cert, key), port) }
            catch (_: Exception) { failure("Couldn’t save the LG pairing. Connect again.", false); return }
            connected = true; deadline?.cancel(); ready()
            scope.launch { runCatching { input() } }
        } else if (type == "error" && id == "register") {
            failure("LG declined pairing. Enable LG Connect Apps, reconnect, and select Yes or Allow on the TV.", false)
        } else pending.remove(id)?.let { reply ->
            if (type == "error" || payload.opt("returnValue") == false) reply.completeExceptionally(
                LgError("LG rejected this action. It may not be available on the current TV screen."))
            else if (type == "response") reply.complete(payload)
            else reply.completeExceptionally(LgError("LG returned an unexpected response."))
        }
    }

    suspend fun request(uri: String, payload: JSONObject? = null): JSONObject {
        if (!connected) throw LgError("Connect to LG before using its controls.")
        if (pending.size >= 12) throw LgError("The TV is busy. Try again shortly.")
        val epoch = generation
        val id = (++nextId).toString()
        val reply = CompletableDeferred<JSONObject>()
        pending[id] = reply
        try {
            val frame = json("id" to id, "type" to "request", "uri" to uri)
            if (payload != null) frame.put("payload", payload)
            if (channel?.send(frame.toString()) != true)
                throw LgError("Couldn’t send the LG command.")
            return withTimeout(6000) { reply.await() }
        } finally { if (epoch == generation) pending.remove(id) }
    }

    private suspend fun input(): LgChannel {
        pointer?.let { return it }
        openingInput?.let { return withTimeout(7000) { it.await() } }
        val epoch = generation
        val result = CompletableDeferred<LgChannel>()
        openingInput = result
        var candidate: LgChannel? = null
        try {
            val data = request("ssap://com.webos.service.networkinput/getPointerInputSocket")
            val url = try { lgInputUrl(data.optString("socketPath"), address, secure) }
            catch (_: Exception) { throw LgError("LG returned an input connection outside the selected TV.") }
            if (epoch != generation) throw CancellationException()
            candidate = connector.open(url, if (secure) fingerprint else null, LgEvents(
                opened = { _ -> scope.launch { if (epoch == generation) candidate?.let { pointer = it; result.complete(it) } else result.cancel() } },
                message = {},
                failed = { _, _ -> scope.launch { if (epoch == generation) { pointer = null; result.completeExceptionally(LgError("LG navigation could not connect. Try again.")) } } },
                closed = { scope.launch { if (epoch == generation) { pointer = null; result.completeExceptionally(LgError("LG navigation connection closed. Try again.")) } } }
            ))
            return withTimeout(7000) { result.await() }
        } catch (error: Exception) { candidate?.close(); throw error }
        finally { if (openingInput === result) openingInput = null }
    }

    suspend fun key(name: String) {
        if (queuedKeys >= 8) throw LgError("The TV is busy. Release the control and try again.")
        val epoch = generation
        queuedKeys++
        try { controls.withLock {
            if (epoch != generation) throw CancellationException()
            sendKey(name)
        } } finally { queuedKeys-- }
    }

    private suspend fun sendKey(name: String) {
        val command = lgKey(name)
        when {
            command.mute -> {
                val state = request("ssap://audio/getMute").opt("mute") as? Boolean ?: throw LgError("LG did not return its mute state.")
                request("ssap://audio/setMute", json("mute" to !state))
            }
            command.uri.isNotEmpty() -> request(command.uri)
            else -> if (!input().send(command.button)) throw LgError("LG navigation could not be sent.")
        }
    }
    suspend fun text(value: String) { require(value.isNotBlank() && value.length <= 2000); request("ssap://com.webos.service.ime/insertText", json("text" to value, "replace" to 0)) }
    suspend fun launch(app: TvApp) { require(validAppId(app.id)); request("ssap://system.launcher/launch", json("id" to app.id)) }
    suspend fun refreshApps() { apps(lgApps(request("ssap://com.webos.applicationManager/listApps"))) }
}
