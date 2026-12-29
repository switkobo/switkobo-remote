package app.tvremote.android

import android.app.Application
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.Proxy
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

internal data class TvApp(val name: String, val id: String, val deepLink: Boolean = true, val brand: String = "")
internal val featuredApps = listOf(
    TvApp("YouTube", "111299001912", brand = "youtube"),
    TvApp("Netflix", "3201907018807", brand = "netflix"),
    TvApp("Prime Video", "3201910019365", brand = "primevideo"),
    TvApp("Disney+", "3201901017640", brand = "disneyplus"),
)

private fun obj(vararg fields: Pair<String, Any>): JSONObject = JSONObject().apply {
    fields.forEach { (name, value) -> put(name, value) }
}

internal class TvRemoteModel(application: Application) : AndroidViewModel(application) {
    val store = ConnectionStore(application)
    var profile by mutableStateOf(store.profile)
        private set
    var state by mutableStateOf("disconnected")
        private set
    var status by mutableStateOf("")
        private set
    var notice by mutableStateOf("")
    var haptics by mutableStateOf(store.prefs.getBoolean("haptics", true))
        private set
    var sounds by mutableStateOf(store.prefs.getBoolean("sounds", false))
        private set
    var reconnect by mutableStateOf(store.prefs.getBoolean("reconnect", true))
        private set
    var theme by mutableStateOf(store.prefs.getString("theme", "system").orEmpty())
        private set
    var gestureMode by mutableStateOf(store.prefs.getBoolean("gesture", false))
        private set
    var devices by mutableStateOf<List<TvProfile>>(emptyList())
        private set
    var scanning by mutableStateOf(false)
        private set
    var installed by mutableStateOf<List<TvApp>>(emptyList())
        private set
    var shortcuts by mutableStateOf(readShortcuts())
        private set
    var keyboardActive by mutableStateOf(false)
        private set
    var youtubeLinked by mutableStateOf(profile?.let { store.youtubeScreen(it.address) } != null)
        private set
    var youtubeBusy by mutableStateOf(false)
        private set
    var youtubeMessage by mutableStateOf("")
        private set
    var keyboardDraft by mutableStateOf("")
    private val youtube = YoutubeRemote(scope = viewModelScope, deviceId = store.youtubeDeviceId())
    private var youtubeJob: Job? = null
    private var youtubeEpoch = 0L
    var playbackPage by mutableStateOf(false)
    var shareLink by mutableStateOf<String?>(null)
    var remoteOpenCount by mutableIntStateOf(0)
        private set
    private var active = false
    private var attempt = 0L
    private var failures = 0
    private var socket: WebSocket? = null
    private var transport: OkHttpClient? = null
    private var pending: Job? = null
    private var retry: Job? = null
    private var powerRequest: Job? = null
    private var lg: LgRemote? = null
    private val lan = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false)
        .callTimeout(1800, TimeUnit.MILLISECONDS).build()

    fun foreground() {
        active = true
        youtube.setActive(true)
        if (reconnect && state == "disconnected" && profile?.let {
            if (it.brand == "lg") store.lgPairing(it.address) else store.pairing(it.address)
        } != null) connect()
    }

    fun background() {
        active = false
        youtube.setActive(false)
        retry?.cancel()
        closeSocket()
        state = "disconnected"
    }

    fun preferences(key: String, value: Boolean) {
        store.prefs.edit().putBoolean(key, value).apply()
        when (key) {
            "haptics" -> haptics = value
            "sounds" -> sounds = value
            "gesture" -> gestureMode = value
            "reconnect" -> {
                reconnect = value
                if (value) foreground()
                else if (state == "reconnecting") { retry?.cancel(); state = "disconnected" }
            }
        }
    }

    fun setThemeChoice(value: String) {
        theme = value
        store.prefs.edit().putString("theme", value).apply()
    }

    fun openRemote() {
        playbackPage = false
        shareLink = null
        remoteOpenCount++
    }

    fun select(tv: TvProfile) {
        youtubeEpoch++
        youtubeJob?.cancel()
        youtube.close()
        youtubeBusy = false
        youtubeMessage = ""
        if (profile?.brand != tv.brand) {
            shortcuts = emptyList()
            store.prefs.edit().remove("shortcuts").apply()
            store.forgetYoutubeScreen(tv.address)
        }
        store.saveProfile(tv)
        profile = tv
        youtubeLinked = store.youtubeScreen(tv.address) != null
        failures = 0
        connect()
    }

    fun forgetPairing() {
        unlinkYoutube()
        profile?.let { if (it.brand == "lg") store.forgetLgPairing(it.address) else store.forgetPairing(it.address) }
        retry?.cancel()
        closeSocket()
        state = "disconnected"
        status = "Pair again when the TV is ready."
    }

    private fun closeSocket() {
        attempt++
        lg?.close()
        lg = null
        pending?.cancel()
        socket?.cancel()
        socket = null
        transport?.dispatcher?.executorService?.shutdown()
        transport?.connectionPool?.evictAll()
        transport = null
        keyboardActive = false
    }

    fun connect() {
        val tv = profile ?: return
        if (!active) return
        retry?.cancel()
        closeSocket()
        installed = emptyList()
        val generation = attempt
        if (tv.brand == "lg") {
            val savedLg = store.lgPairing(tv.address)
            state = "connecting"
            status = if (savedLg == null) "Select Yes or Allow on your LG TV" else "Connecting to LG over Wi-Fi"
            lg = LgRemote(viewModelScope,
                save = { pairing, port -> if (attempt == generation) store.saveLgPairing(tv.address, pairing, port) },
                ready = {
                    if (attempt == generation) { failures = 0; state = "connected"; status = ""; refreshApps() }
                },
                failure = { message, retry -> if (attempt == generation) failed(message, retry) },
                apps = { apps -> if (attempt == generation) installed = apps })
            lg?.connect(tv, savedLg, store.lgPort(tv.address))
            return
        }
        val saved = store.pairing(tv.address)
        state = "connecting"
        status = if (saved == null) "Select Allow on your TV" else "Connecting over Wi-Fi"
        val requestUrl = "https://${tv.address}:8002/api/v2/channels/samsung.remote.control".toHttpUrl()
            .newBuilder().addQueryParameter("name", Base64.encodeToString("TV Remote Android".toByteArray(), Base64.NO_WRAP))
            .apply { if (!saved?.token.isNullOrEmpty()) addQueryParameter("token", saved?.token) }.build()
        val trust = TvCertificate(saved?.certificate)
        val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        val client = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
            .sslSocketFactory(tls.socketFactory, trust).hostnameVerifier { host, _ -> host == tv.address }
            .connectTimeout(7, TimeUnit.SECONDS).pingInterval(12, TimeUnit.SECONDS).build()
        transport = client
        socket = client.newWebSocket(Request.Builder().url(requestUrl).build(), object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text.length > 1048576) return
                viewModelScope.launch {
                    if (attempt != generation) return@launch
                    val event = runCatching { JSONObject(text) }.getOrNull() ?: return@launch
                    when (event.optString("event")) {
                        "ms.channel.connect" -> if (state == "connecting") {
                            val certificate = trust.fingerprint ?: return@launch
                            val token = event.optJSONObject("data")?.optString("token").orEmpty()
                                .ifEmpty { saved?.token.orEmpty() }.take(4096)
                            if (runCatching { store.savePairing(tv.address, Pairing(certificate, token)) }.isFailure) {
                                failed("Couldn’t save TV pairing. Try connecting again.", false)
                                return@launch
                            }
                            pending?.cancel()
                            failures = 0
                            state = "connected"
                            status = ""
                            refreshApps()
                            if (tv.mac.isEmpty()) launch {
                                val detected = withContext(Dispatchers.IO) { inspect(tv.address) }
                                if (attempt == generation && !detected?.mac.isNullOrEmpty()) {
                                    val updated = tv.copy(mac = detected!!.mac)
                                    store.saveProfile(updated)
                                    profile = updated
                                }
                            }
                        }
                        "ms.channel.unauthorized" -> failed("TV declined the connection. Check Device Connection Manager and select Allow.", false)
                        "ms.remote.imeStart" -> keyboardActive = true
                        "ms.remote.imeEnd" -> keyboardActive = false
                        "ed.installedApp.get" -> {
                            val apps = event.optJSONObject("data")?.optJSONArray("data")
                            installed = (0 until minOf(apps?.length() ?: 0, 300)).mapNotNull { index ->
                                val item = apps?.optJSONObject(index) ?: return@mapNotNull null
                                val id = item.optString("appId")
                                val name = item.optString("name").take(60).trim()
                                if (!validAppId(id) || name.isBlank()) null else TvApp(name, id, item.optInt("app_type") == 2)
                            }.distinctBy(TvApp::id)
                        }
                    }
                }
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                viewModelScope.launch {
                    if (attempt == generation) {
                        if (trust.changed) failed("TV certificate changed. Verify the TV, then forget its pairing in Settings.", false)
                        else failed("Couldn’t reach the TV. Check that it’s on and on the same Wi-Fi.", saved != null || state == "connected")
                    }
                }
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                viewModelScope.launch { if (attempt == generation) failed("TV connection closed.", saved != null || state == "connected") }
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, null)
            }
        })
        pending = viewModelScope.launch {
            delay(if (saved == null) 30_000 else 12_000)
            if (attempt == generation && state == "connecting") {
                failed(if (saved == null) "Pairing timed out. Turn on the TV and select Allow." else "TV isn’t ready.", saved != null)
            }
        }
    }

    private fun failed(message: String, canRetry: Boolean) {
        closeSocket()
        state = "disconnected"
        status = message
        if (canRetry && active && reconnect) {
            state = "reconnecting"
            retry = viewModelScope.launch {
                delay(listOf(1500L, 3000L, 5000L, 10000L, 20000L, 30000L)[minOf(failures++, 5)])
                connect()
            }
        }
    }

    private fun send(method: String, params: JSONObject): Boolean {
        val current = socket ?: return false
        return state == "connected" && current.queueSize() < 16384 &&
            current.send(obj("method" to method, "params" to params).toString())
    }

    fun key(key: String) {
        if (key == "VOLUP" || key == "VOLDOWN") { viewModelScope.launch { volumeStep(key) }; return }
        if (profile?.brand == "lg") { lgAction { it.key(key) }; return }
        send("ms.remote.control", obj("Cmd" to "Click", "DataOfCmd" to "KEY_$key",
            "Option" to "false", "TypeOfRemote" to "SendRemoteKey"))
    }

    suspend fun volumeStep(key: String): Boolean {
        require(key == "VOLUP" || key == "VOLDOWN")
        if (state != "connected") return false
        val generation = attempt
        return try {
            if (profile?.brand == "lg") {
                val connection = lg ?: return false
                connection.key(key)
                generation == attempt && state == "connected"
            } else send("ms.remote.control", obj("Cmd" to "Click", "DataOfCmd" to "KEY_$key",
                "Option" to "false", "TypeOfRemote" to "SendRemoteKey"))
        } catch (_: kotlinx.coroutines.TimeoutCancellationException) {
            if (generation == attempt) notice = "LG did not confirm the volume change. Check the TV before trying again."
            false
        } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (error: Exception) {
            if (generation == attempt) notice = (error as? LgError)?.message ?: "Couldn’t change the TV volume."
            false
        }
    }

    fun text(text: String): Boolean {
        if (text.isBlank() || text.length > 2000) return false
        if (profile?.brand == "lg") {
            if (state != "connected" || lg == null) return false
            lgAction { it.text(text) }; return true
        }
        send("ms.channel.emit", obj("event" to "custom.remote.textReceived", "to" to "broadcast"))
        return send("ms.remote.control", obj("Cmd" to Base64.encodeToString(text.toByteArray(Charsets.UTF_8), Base64.NO_WRAP),
            "DataOfCmd" to "base64", "TypeOfRemote" to "SendInputString"))
    }

    fun linkYoutube(code: String) {
        val address = profile?.address ?: return
        runYoutube {
            val screen = youtube.pair(code)
            store.saveYoutubeScreen(address, screen)
            youtubeLinked = true
            youtubeMessage = "YouTube linked. Type or dictate a search below."
        }
    }

    fun unlinkYoutube() {
        youtubeEpoch++
        youtubeJob?.cancel()
        youtube.close()
        youtubeBusy = false
        profile?.let { store.forgetYoutubeScreen(it.address) }
        youtubeLinked = false
        youtubeMessage = "YouTube unlinked from this phone."
    }

    fun searchYoutube(text: String) {
        val address = profile?.address ?: return
        val screen = store.youtubeScreen(address) ?: return
        if (text.isBlank() || text.length > 2000) return
        runYoutube {
            youtube.search(screen, text)
            youtubeMessage = "Search sent to YouTube. Check the results on your TV."
        }
    }

    fun clearYoutubeMessage() { youtubeMessage = "" }

    private fun runYoutube(action: suspend () -> Unit) {
        if (youtubeBusy) return
        val generation = ++youtubeEpoch
        youtubeBusy = true
        youtubeMessage = ""
        youtubeJob = viewModelScope.launch {
            try { kotlinx.coroutines.withTimeout(30000) { action() } }
            catch (_: kotlinx.coroutines.TimeoutCancellationException) {
                if (generation == youtubeEpoch) youtubeMessage = "YouTube took too long. Check the TV before trying again."
            }
            catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
            catch (error: Exception) {
                if (generation == youtubeEpoch) youtubeMessage = (error as? YoutubeError)?.message
                    ?: "Couldn’t connect to YouTube. Check your internet connection and try again."
            } finally { if (generation == youtubeEpoch) youtubeBusy = false }
        }
    }

    fun refreshApps() {
        if (profile?.brand == "lg") lgAction { it.refreshApps() }
        else send("ms.channel.emit", obj("event" to "ed.installedApp.get", "to" to "host"))
    }

    private fun lgAction(action: suspend (LgRemote) -> Unit) {
        val connection = lg ?: return
        if (state != "connected") return
        val generation = attempt
        viewModelScope.launch {
            try { action(connection) }
            catch (cancelled: kotlinx.coroutines.TimeoutCancellationException) {
                if (attempt == generation) notice = "LG did not confirm the action. Check the TV before trying again."
            }
            catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
            catch (error: Exception) {
                if (attempt == generation) notice = (error as? LgError)?.message ?: "LG couldn’t complete this action. Try again."
            }
        }
    }

    fun featured(preset: TvApp): TvApp {
        val target = if (profile?.brand == "lg") lgApp(preset) else preset
        val aliases = when (preset.brand) {
            "primevideo" -> listOf("primevideo", "amazonprimevideo", "amazonprime", "amazon")
            "disneyplus" -> listOf("disney", "disneyplus")
            else -> listOf(preset.brand)
        }
        return (shortcuts + installed).firstOrNull {
            it.id == target.id || it.name.lowercase().replace("+", "plus").filter(Char::isLetterOrDigit) in aliases
        }?.copy(name = preset.name, brand = preset.brand) ?: target
    }

    private fun readShortcuts(): List<TvApp> = runCatching {
        val data = org.json.JSONArray(store.prefs.getString("shortcuts", "[]"))
        (0 until minOf(data.length(), 16)).map { data.getJSONObject(it) }.mapNotNull {
            val id = it.optString("id")
            val name = it.optString("name").take(60)
            if (name.isBlank() || !validAppId(id)) null else TvApp(name, id, it.optBoolean("deepLink", true))
        }
    }.getOrDefault(emptyList())

    fun updateShortcut(app: TvApp, save: Boolean) {
        if (!validAppId(app.id) || app.name.isBlank()) return
        shortcuts = if (save) (shortcuts.filterNot { it.id == app.id } + app).takeLast(16)
        else shortcuts.filterNot { it.id == app.id }
        val array = org.json.JSONArray()
        shortcuts.forEach { array.put(obj("id" to it.id, "name" to it.name, "deepLink" to it.deepLink)) }
        store.prefs.edit().putString("shortcuts", array.toString()).apply()
    }

    fun launchApp(app: TvApp) {
        val tv = profile ?: return
        if (state != "connected" || !validAppId(app.id)) return
        if (tv.brand == "lg") { lgAction { it.launch(app) }; return }
        val generation = attempt
        viewModelScope.launch {
            val variants = listOf(listOf("11101200001", "3201907018807"),
                listOf("3201512006785", "3201910019365"), listOf("3201901017640", "3202009021709", "3202204027038"))
            val ids = (listOf(app.id) + variants.firstOrNull { app.id in it }.orEmpty()).distinct()
            var id = app.id
            for (candidate in ids) {
                val info = withContext(Dispatchers.IO) { api(tv.address, "applications/$candidate") }
                if (attempt != generation) return@launch
                if (info?.optString("id") == candidate) {
                    id = candidate
                    val code = withContext(Dispatchers.IO) { postApp(tv.address, id) }
                    if (attempt != generation) return@launch
                    if (code == 200) { notice = "Launch request sent for ${app.name}."; return@launch }
                    break
                }
            }
            if (send("ms.channel.emit", obj("event" to "ed.apps.launch", "to" to "host",
                    "data" to obj("appId" to id, "action_type" to if (app.deepLink) "DEEP_LINK" else "NATIVE_LAUNCH", "metaTag" to "")))) {
                notice = "Launch request sent for ${app.name}."
            }
        }
    }

    fun power() {
        val tv = profile ?: return
        if (state == "connecting" || powerRequest?.isActive == true) return
        if (state != "connected" && tv.mac.isEmpty()) {
            notice = "Save the TV’s MAC address to wake it, or turn it on and reconnect."
            connect()
            return
        }
        val generation = attempt
        val connected = state == "connected"
        if (tv.brand == "lg" && connected) { lgAction { it.key("POWER") }; return }
        powerRequest = viewModelScope.launch {
            val powerState = if (connected) withContext(Dispatchers.IO) {
                api(tv.address, "")?.optJSONObject("device")?.optString("PowerState")?.lowercase()
            } else null
            if (attempt != generation) return@launch
            if (connected && powerState == "on") { key("POWER"); delay(900); return@launch }
            if (connected && powerState !in listOf("off", "standby")) {
                notice = "Couldn’t verify the TV’s power state. Try again when it is ready."
                return@launch
            }
            if (tv.mac.isEmpty()) { notice = "Save the TV’s MAC address to wake it."; return@launch }
            val sent = withContext(Dispatchers.IO) { wake(tv) }
            if (attempt != generation) return@launch
            notice = if (sent) "Wake request sent. The TV must support wake over Wi-Fi." else "Couldn’t send a wake request."
            if (sent) { delay(1200); if (attempt == generation) connect() }
        }
    }

    fun scan() {
        if (scanning) return
        scanning = true
        devices = emptyList()
        viewModelScope.launch {
            val saved = profile?.address
            devices = withContext(Dispatchers.IO) { discover(saved) }
            scanning = false
        if (devices.isEmpty()) notice = "No Samsung or LG webOS TVs found. Enter your TV’s IP address to connect."
        }
    }

    private fun api(address: String, path: String): JSONObject? = runCatching {
        val request = Request.Builder().url("http://$address:8001/api/v2/$path").build()
        lan.newCall(request).execute().use { response ->
            val body = response.body ?: return null
            if (!response.isSuccessful || body.source().request(65537)) return null
            JSONObject(body.string())
        }
    }.getOrNull()

    private fun postApp(address: String, id: String): Int = runCatching {
        val request = Request.Builder().url("http://$address:8001/api/v2/applications/$id")
            .method("POST", okhttp3.FormBody.Builder().build()).build()
        lan.newCall(request).execute().use { it.code }
    }.getOrDefault(0)

    private fun inspect(address: String): TvProfile? {
        val device = api(address, "")?.optJSONObject("device") ?: return null
        if (device.optString("type") != "Samsung SmartTV") return null
        return TvProfile(address, device.optString("name").take(60).ifBlank { "Samsung TV" },
            normalizeMac(device.optString("wifiMac")).orEmpty())
    }

    private fun discover(saved: String?): List<TvProfile> {
        val addresses = linkedSetOf<String>()
        val descriptions = mutableMapOf<String, String>()
        saved?.let { addresses.add(it) }
        val search = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n" +
            "MX: 1\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n").toByteArray()
        runCatching {
            MulticastSocket().use { socket ->
                socket.timeToLive = 1
                socket.soTimeout = 400
                val group = InetAddress.getByName("239.255.255.250")
                val interfaces = NetworkInterface.getNetworkInterfaces().toList()
                    .filter { it.isUp && !it.isLoopback && it.supportsMulticast() &&
                        it.inetAddresses.toList().any { ip -> privateAddress(ip.hostAddress.orEmpty()) } }
                for (network in interfaces) {
                    runCatching {
                        socket.networkInterface = network
                        socket.send(DatagramPacket(search, search.size, group, 1900))
                    }
                }
                val deadline = android.os.SystemClock.elapsedRealtime() + 2200
                while (android.os.SystemClock.elapsedRealtime() < deadline && addresses.size < 12) {
                    val reply = DatagramPacket(ByteArray(8192), 8192)
                    try { socket.receive(reply) } catch (_: SocketTimeoutException) { continue }
                    val from = reply.address.hostAddress.orEmpty()
                    val text = String(reply.data, 0, reply.length)
                    if (privateAddress(from) && text.startsWith("HTTP/1.")) {
                        addresses.add(from)
                        val location = Regex("(?im)^location:\\s*(.+)$").find(text)?.groupValues?.get(1)?.trim()
                        if (location != null && tvHttpUrl(location, from) != null) descriptions[from] = location
                    }
                }
            }
        }
        return addresses.mapNotNull { address -> inspect(address) ?: descriptions[address]?.let { inspectLg(address, it)?.profile } }.sortedBy(TvProfile::name)
    }

    private fun wake(tv: TvProfile): Boolean = runCatching {
        val target = InetAddress.getByName(tv.address)
        val bytes = tv.mac.split(':').map { it.toInt(16).toByte() }.toByteArray()
        val packet = ByteArray(102) { index -> if (index < 6) 0xff.toByte() else bytes[(index - 6) % 6] }
        val broadcasts = NetworkInterface.getNetworkInterfaces().toList().flatMap { it.interfaceAddresses }
            .filter { entry ->
                val prefix = entry.networkPrefixLength.toInt()
                val ip = entry.address
                if (ip !is Inet4Address || prefix !in 8..30 || entry.broadcast == null) false
                else {
                    val mask = -1 shl (32 - prefix)
                    fun bits(value: InetAddress) = java.nio.ByteBuffer.wrap(value.address).int and mask
                    bits(ip) == bits(target)
                }
            }.mapNotNull { it.broadcast }.distinct()
        java.net.DatagramSocket().use { socket ->
            socket.broadcast = true
            var sent = false
            repeat(2) {
                for (destination in broadcasts + target) {
                    if (runCatching { socket.send(DatagramPacket(packet, packet.size, destination, 9)) }.isSuccess) sent = true
                }
            }
            sent
        }
    }.getOrDefault(false)

    override fun onCleared() { background(); youtube.close(); lan.connectionPool.evictAll(); super.onCleared() }
}

internal fun validAppId(id: String) = id.matches(Regex("[a-zA-Z0-9._-]{1,160}"))

internal class TvCertificate(private val expected: String?) : X509TrustManager {
    @Volatile var fingerprint: String? = null
        private set
    @Volatile var changed = false
        private set
    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        throw CertificateException("Client certificates are not accepted")
    }
    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        val leaf = chain?.firstOrNull() ?: throw CertificateException("TV certificate missing")
        val hash = MessageDigest.getInstance("SHA-256").digest(leaf.encoded).joinToString("") { "%02x".format(it) }
        if (expected != null && expected != hash) {
            changed = true
            throw CertificateException("TV certificate changed")
        }
        fingerprint = hash
    }
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}
