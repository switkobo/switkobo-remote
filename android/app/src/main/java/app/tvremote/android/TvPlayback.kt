
package app.tvremote.android

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.Proxy
import java.util.concurrent.TimeUnit

internal data class ReceiverStatus(val transport: String, val position: Double?, val uri: String, val duration: Double?)
private const val AV_TRANSPORT = "urn:schemas-upnp-org:service:AVTransport:1"

private fun xml(text: String) = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    .replace("\"", "&quot;").replace("'", "&apos;")
private fun String.tag(name: String) = Regex("<(?:\\w+:)?$name(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?$name>")
    .find(this)?.groupValues?.get(1).orEmpty().replace("&amp;", "&")
private fun duration(value: String) = value.takeIf { it.matches(Regex("""\d{1,3}:\d{2}:\d{2}(?:\.\d+)?""")) }?.let(::subtitleTime)
private class ReceiverError(val code: String) : Exception()

internal class TvPlayback(private val address: String, private val brand: String = "samsung") {
    private var endpoint: String? = null
    private val http = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false)
        .callTimeout(5, TimeUnit.SECONDS).build()

    suspend fun status(): ReceiverStatus {
        val state = soap("GetTransportInfo").tag("CurrentTransportState")
        val data = soap("GetPositionInfo")
        return ReceiverStatus(state, duration(data.tag("RelTime")), data.tag("TrackURI"),
            duration(data.tag("TrackDuration"))?.takeIf { it > 0 })
    }

    suspend fun open(uri: String, title: String, duration: Double, previous: String?) {
        val state = status()
        if (previous != null && state.uri.isNotEmpty() && state.uri != previous) {
            throw PlaybackError("Another video is open on the TV.")
        }
        if (state.transport in listOf("PLAYING", "PAUSED_PLAYBACK", "TRANSITIONING")) {
            command("Stop")
            var stopped = false
            for (attempt in 0..7) {
                if (soap("GetTransportInfo").tag("CurrentTransportState") in listOf("STOPPED", "NO_MEDIA_PRESENT")) {
                    stopped = true
                    break
                }
                delay(100)
            }
            if (!stopped) throw PlaybackError("The TV is still stopping the previous video. Try again.")
        }
        val length = if (duration > 0) " duration=\"" + timecode(duration).substringBefore(',') + "\"" else ""
        val metadata = """<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="movie" parentID="0" restricted="1"><dc:title>""" +
            xml(title) + """</dc:title><upnp:class>object.item.videoItem</upnp:class><res$length protocolInfo="http-get:*:video/mpeg:DLNA.ORG_OP=00;DLNA.ORG_CI=1">""" +
            xml(uri) + "</res></item></DIDL-Lite>"
        try { soap("SetAVTransportURI", "CurrentURI" to uri, "CurrentURIMetaData" to metadata) }
        catch (_: ReceiverError) { throw PlaybackError("The TV couldn’t open this stream.") }
        for (attempt in 0..7) {
            try { soap("Play", "Speed" to "1"); return }
            catch (error: ReceiverError) {
                if (error.code != "701" || attempt == 7) throw PlaybackError("The TV couldn’t start this video.")
                val playing = status()
                if (playing.transport == "PLAYING" && playing.uri == uri) return
                delay(250)
            }
        }
    }

    suspend fun command(action: String) {
        try {
            if (action == "Play") soap(action, "Speed" to "1") else soap(action)
        } catch (_: ReceiverError) { throw PlaybackError("The TV couldn’t " + action.lowercase() + " this video.") }
    }

    private suspend fun soap(action: String, vararg args: Pair<String, String>): String = withContext(Dispatchers.IO) {
        if (!privateAddress(address)) throw PlaybackError("Connect to your TV first.")
        if (endpoint == null) endpoint = if (brand == "lg") findLgRenderer(address)
            else "http://$address:9197/upnp/control/AVTransport1"
        val target = endpoint?.let { tvHttpUrl(it, address) } ?: throw PlaybackError("The TV returned an invalid video receiver.")
        val params = args.joinToString("") { (name, value) -> "<$name>" + xml(value) + "</$name>" }
        val content = """<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:u="$AV_TRANSPORT"><s:Body><u:$action><InstanceID>0</InstanceID>$params</u:$action></s:Body></s:Envelope>"""
        val request = Request.Builder().url(target)
            .header("SOAPAction", "\"$AV_TRANSPORT#$action\"")
            .post(content.toRequestBody("text/xml; charset=utf-8".toMediaType())).build()
        try {
            http.newCall(request).execute().use { response ->
                val text = response.boundedBytes(65536).decodeToString()
                val code = text.tag("errorCode")
                if (code.isNotEmpty() || !response.isSuccessful) throw ReceiverError(code)
                text
            }
        } catch (_: java.io.IOException) { throw PlaybackError("Can’t reach the TV player. Check your Wi-Fi and TV power.") }
    }
}
