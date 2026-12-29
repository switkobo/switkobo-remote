package app.tvremote.android

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.jsoup.Jsoup
import org.jsoup.nodes.Element
import org.jsoup.parser.Parser
import java.net.DatagramPacket
import java.net.InetAddress
import java.net.MulticastSocket
import java.net.Proxy
import java.net.SocketTimeoutException
import java.net.URI
import java.util.concurrent.TimeUnit

internal fun tvHttpUrl(value: String, address: String): String? {
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    return value.takeIf { privateAddress(address) && it.length <= 2048 && uri.scheme == "http" &&
        uri.host == address && uri.rawUserInfo == null && uri.rawFragment == null && (uri.port == -1 || uri.port in 1..65535) }
}
internal data class LgDescription(val profile: TvProfile, val renderer: String)
internal fun parseLgDescription(text: String, address: String, location: String): LgDescription? {
    if (tvHttpUrl(location, address) == null || text.length > 131072 || Regex("<!DOCTYPE|<!ENTITY", RegexOption.IGNORE_CASE).containsMatchIn(text)) return null
    val root = Jsoup.parse(text, "", Parser.xmlParser())
    fun Element.value(name: String) = allElements.firstOrNull { it.tagName().substringAfter(':') == name }?.text().orEmpty().trim()
    if (!Regex("^LG(?:\\b|\\s)", RegexOption.IGNORE_CASE).containsMatchIn(root.value("manufacturer")) ||
        root.allElements.none { it.tagName().substringAfter(':') == "deviceType" && it.text().contains("MediaRenderer") }) return null
    val renderer = root.allElements.firstOrNull {
        it.tagName().substringAfter(':') == "service" && it.value("serviceType") == "urn:schemas-upnp-org:service:AVTransport:1"
    }?.value("controlURL")?.let { runCatching { tvHttpUrl(URI(location).resolve(it).toString(), address) }.getOrNull() }.orEmpty()
    return LgDescription(TvProfile(address, root.value("friendlyName").take(60).ifBlank { "LG webOS TV" }, brand = "lg"), renderer)
}

private val lgDiscoveryHttp = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false)
    .callTimeout(1800, TimeUnit.MILLISECONDS).build()

internal fun inspectLg(address: String, location: String): LgDescription? {
    val url = tvHttpUrl(location, address) ?: return null
    return runCatching {
        lgDiscoveryHttp.newCall(Request.Builder().url(url).build()).execute().use {
            if (!it.isSuccessful) return null
            parseLgDescription(it.boundedBytes(131072).decodeToString(), address, url)
        }
    }.getOrNull()
}

internal suspend fun findLgRenderer(address: String): String = withContext(Dispatchers.IO) {
    require(privateAddress(address))
    MulticastSocket().use { socket ->
        socket.timeToLive = 1
        socket.soTimeout = 400
        val packet = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n" +
            "MX: 1\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n").toByteArray()
        for (host in listOf("239.255.255.250", address)) {
            socket.send(DatagramPacket(packet, packet.size, InetAddress.getByName(host), 1900))
        }
        val end = System.nanoTime() + 3_500_000_000L
        val seen = mutableSetOf<String>()
        while (System.nanoTime() < end && seen.size < 4) {
            currentCoroutineContext().ensureActive()
            val response = DatagramPacket(ByteArray(8192), 8192)
            try { socket.receive(response) } catch (_: SocketTimeoutException) { continue }
            if (response.address.hostAddress != address) continue
            val text = String(response.data, 0, response.length)
            if (!text.startsWith("HTTP/1.")) continue
            val location = Regex("(?im)^location:\\s*(.+)$").find(text)?.groupValues?.get(1)?.trim() ?: continue
            if (tvHttpUrl(location, address) == null || !seen.add(location)) continue
            inspectLg(address, location)?.renderer?.takeIf(String::isNotEmpty)?.let { return@withContext it }
        }
    }
    throw PlaybackError("LG did not advertise a video receiver. Enable media sharing and try again with the TV on.")
}
