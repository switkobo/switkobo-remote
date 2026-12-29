
package app.tvremote.android

import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import java.net.Inet4Address
import java.net.Proxy
import java.net.UnknownHostException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit

internal open class PlaybackError(message: String, val status: Int = 400) : Exception(message)

internal class MissingPlaylist(message: String) : PlaybackError(message, 502)

internal fun alternateSeriesPage(page: HttpUrl, id: String, season: Int, episode: Int): HttpUrl? {
    if (!id.matches(Regex("[1-9][0-9]{0,9}")) || season !in 0..999 || episode !in 1..9999) return null
    val episodePath = listOf("tv", id, "$season", "$episode")
    return when {
        page.host in setOf("cinejoy.pk", "www.cinejoy.pk") && page.pathSegments == listOf("watch") + episodePath ->
            publicUrl("https://www.movy.sx/tv/$id/$season/$episode")
        page.host in setOf("movy.sx", "www.movy.sx") && page.pathSegments == episodePath ->
            publicUrl("https://cinejoy.pk/watch/tv/$id/$season/$episode")
        else -> null
    }
}

internal val publicNetwork = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false)
    .followSslRedirects(false).callTimeout(15, TimeUnit.SECONDS)
    .dns(object : Dns {
        override fun lookup(hostname: String): List<java.net.InetAddress> {
            val records = Dns.SYSTEM.lookup(hostname)
            if (records.any { address ->
                val b = address.address.map { it.toInt() and 255 }
                if (address is Inet4Address) b[0] in listOf(0, 10, 127) || b[0] >= 224 ||
                    b[0] == 169 && b[1] == 254 || b[0] == 172 && b[1] in 16..31 ||
                    b[0] == 192 && b[1] in listOf(0, 168) || b[0] == 100 && b[1] in 64..127 ||
                    b[0] == 198 && b[1] in listOf(18, 19, 51) || b[0] == 203 && b[1] == 0
                else b[0] !in 32..63 || b[0] == 32 && b[1] == 2 ||
                    b[0] == 32 && b[1] == 1 && (b[2] == 0 || b[2] == 13 && b[3] == 184)
            }) throw UnknownHostException("Private network destination")
            return records
        }
    }).build()

// A retry uses a fresh HTTP/1.1 connection if a page stalls on the first
// transport. It retains the same destination validation and TLS checks.
private val pageRetryNetwork by lazy {
    publicNetwork.newBuilder().protocols(listOf(Protocol.HTTP_1_1))
        .readTimeout(15, TimeUnit.SECONDS).build()
}

internal fun <T> sourcePageRequest(isPage: Boolean, alive: () -> Boolean = { true },
    retrying: () -> Unit = {}, request: (OkHttpClient) -> T): T {
    try {
        return request(publicNetwork)
    } catch (error: InterruptedIOException) {
        if (!isPage || Thread.currentThread().isInterrupted || !alive()) throw error
        retrying()
        return request(pageRetryNetwork)
    }
}

internal fun publicUrl(value: String): HttpUrl {
    val url = value.toHttpUrlOrNull()
    if (url == null || !url.isHttps || url.port != 443 || url.username.isNotEmpty() || url.password.isNotEmpty() ||
        url.toString().length > 8192 || !url.host.contains('.') || url.host.matches(Regex("[0-9.]+")) ||
        listOf(".local", ".localhost", ".lan", ".internal").any(url.host::endsWith)) {
        throw PlaybackError("Use a public HTTPS video link.")
    }
    return url.newBuilder().fragment(null).build()
}

internal fun publicGet(url: HttpUrl, headers: Map<String, String> = emptyMap(), redirects: Boolean = true,
    client: OkHttpClient = publicNetwork): Response {
    var target = publicUrl(url.toString())
    var requestHeaders = headers
    repeat(5) {
        val request = Request.Builder().url(target).apply { requestHeaders.forEach { (name, value) -> header(name, value) } }.build()
        val response = client.newCall(request).execute()
        if (!redirects || response.code !in listOf(301, 302, 303, 307, 308)) return response
        response.use {
            val destination = publicUrl(target.resolve(it.header("Location").orEmpty())?.toString()
                ?: throw PlaybackError("The video source returned an invalid redirect."))
            if (destination.host != target.host) requestHeaders = requestHeaders.withoutCredentials()
            target = destination
        }
    }
    throw PlaybackError("The video source redirected too many times.")
}

internal fun Map<String, String>.withoutCredentials() = filterKeys { name ->
    !name.equals("Cookie", true) && !name.equals("Authorization", true)
}

internal fun Response.boundedBytes(limit: Long): ByteArray {
    val stream = body?.source() ?: throw PlaybackError("The source returned an empty response.")
    if (stream.request(limit + 1)) throw PlaybackError("The source response is too large.")
    return stream.readByteArray()
}

internal fun moviePage(url: HttpUrl): HttpUrl {
    val canonical = when (url.host) {
        "cinejoy.pk", "www.cinejoy.pk" -> Regex("^/movie/([1-9][0-9]*)(?:-[^/]*)?/?$")
            .matchEntire(url.encodedPath)?.let { "https://cinejoy.pk/watch/movie/" + it.groupValues[1] }
        "www.movy.sx", "movy.sx" -> "https://www.movy.sx" + url.encodedPath.trimEnd('/') + "?play=true"
        else -> null
    }
    return canonical?.let(::publicUrl) ?: url
}
