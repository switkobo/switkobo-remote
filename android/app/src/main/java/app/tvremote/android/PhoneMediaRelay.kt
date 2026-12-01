
package app.tvremote.android

import android.content.Context
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.FFmpegKitConfig
import com.arthenica.ffmpegkit.FFprobeKit
import com.arthenica.ffmpegkit.Level
import fi.iki.elonen.NanoHTTPD
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import java.io.Closeable
import java.io.File
import java.io.InputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

internal class PhoneMediaRelay(context: Context, private val tv: String, private val source: VideoSource,
    private val rendition: Rendition, private val position: Double, caption: Caption?, subtitleDelay: Double) : Closeable {
    private val app = context.applicationContext
    private val token = UUID.randomUUID().toString()
    private val local = localInterface(tv)
    private val directory = File(app.cacheDir, "relay-$token")
    private val media = ConcurrentHashMap<String, HttpUrl>()
    private val closed = AtomicBoolean()
    private val received = AtomicBoolean()
    @Volatile private var done = false
    @Volatile private var success = false
    @Volatile private var sessionId: Long? = null
    private var pipe: String? = null
    private var output: InputStream? = null
    private var inputServer: NanoHTTPD? = null
    private var tvServer: NanoHTTPD? = null
    @Volatile var uri: String? = null
        private set
    var duration = 0.0
        private set
    private val captions = caption?.let { toSrt(it.srt, subtitleDelay - position) }.orEmpty()

    private fun remember(url: HttpUrl): String {
        val key = UUID.nameUUIDFromBytes(url.toString().toByteArray()).toString()
        if (media.size > 45_000 && !media.containsKey(key)) throw PlaybackError("The video playlist is too large.")
        media[key] = url
        return "/$token/$key"
    }

    suspend fun start(): String = withContext(Dispatchers.IO) {
        try {
            if (closed.get()) throw PlaybackError("Playback ended.")
            val input = object : NanoHTTPD("127.0.0.1", 0) {
                override fun serve(session: IHTTPSession): Response {
                    val target = session.uri.takeIf { it.startsWith("/$token/") }?.substringAfterLast('/')
                        ?.let(media::get) ?: return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "")
                    return try { upstream(target, session.headers["range"]) }
                    catch (_: Exception) { newFixedLengthResponse(Response.Status.SERVICE_UNAVAILABLE, "text/plain", "") }
                }
            }
            inputServer = input
            input.start(10_000, true)
            if (source.mp4 && position == 0.0) {
                val address = "http://127.0.0.1:" + input.listeningPort + remember(rendition.video)
                duration = FFprobeKit.getMediaInformation(address, 8_000).mediaInformation?.duration
                    ?.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0.0 } ?: 0.0
            }
            val outPath = FFmpegKitConfig.registerNewFFmpegPipe(app) ?: throw PlaybackError("Can’t open the Android video converter.")
            pipe = outPath
            val fd = Os.open(outPath, OsConstants.O_RDONLY or OsConstants.O_NONBLOCK, 0)
            fun readPipe(data: ByteArray, start: Int, length: Int): Int = try { Os.read(fd, data, start, length) } catch (error: ErrnoException) {
                if (error.errno != OsConstants.EAGAIN) throw error
                0
            }
            val fifo = object : InputStream() {
                private val one = ByteArray(1)
                override fun read(): Int = if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 255
                override fun read(data: ByteArray, start: Int, length: Int): Int {
                    if (length == 0) return 0
                    while (!closed.get()) {
                        val count = try { readPipe(data, start, length) } catch (_: ErrnoException) { return -1 }
                        if (count > 0) return count
                        if (done) return -1
                        Thread.sleep(35)
                    }
                    return -1
                }
                override fun close() { runCatching { Os.close(fd) } }
            }
            output = fifo
            val args = buildList {
                addAll(listOf("-hide_banner", "-loglevel", "quiet", "-nostdin", "-y"))
                fun inputFor(url: HttpUrl) {
                    addAll(listOf("-re", "-ss", "%.3f".format(java.util.Locale.ROOT, position),
                        "-protocol_whitelist", "http,tcp", "-rw_timeout", "15000000"))
                    if (!source.mp4) addAll(listOf("-f", "hls", "-extension_picky", "0", "-allowed_extensions", "ALL"))
                    addAll(listOf("-i", "http://127.0.0.1:" + input.listeningPort + remember(url)))
                }
                inputFor(rendition.video)
                rendition.audio?.let(::inputFor)
                addAll(listOf("-map", "0:v:0", "-map", if (rendition.audio == null) "0:a:0?" else "1:a:0"))
                if (captions.isNotBlank()) {
                    directory.mkdirs()
                    val file = File(directory, "captions.srt").apply { writeText(captions) }
                    addAll(listOf("-vf", "subtitles=" + file.absolutePath, "-c:v", "h264_mediacodec",
                        "-b:v", if (rendition.height >= 1080) "5000k" else "3000k", "-c:a", "copy"))
                } else addAll(listOf("-c", "copy"))
                addAll(listOf("-avoid_negative_ts", "make_zero", "-muxdelay", "0", "-flush_packets", "1", "-f", "mpegts", outPath))
            }
            FFmpegKitConfig.setLogLevel(Level.AV_LOG_QUIET)
            sessionId = FFmpegKit.executeWithArgumentsAsync(args.toTypedArray()) { result ->
                success = result.returnCode?.isValueSuccess == true
                done = true
            }.sessionId
            if (closed.get()) {
                sessionId?.let { FFmpegKit.cancel(it) }
                throw PlaybackError("Playback ended.")
            }
            val initial = ByteArray(32768)
            val deadline = android.os.SystemClock.elapsedRealtime() + 25_000
            var size = 0
            while (!closed.get() && android.os.SystemClock.elapsedRealtime() < deadline && size == 0) {
                size = readPipe(initial, 0, initial.size)
                if (size == 0 && done) break
                if (size == 0) Thread.sleep(45)
            }
            if (size <= 0) throw PlaybackError(if (captions.isNotBlank())
                "This phone couldn’t prepare video with subtitles. Try a lower quality or turn subtitles off."
                else "This stream couldn’t be prepared on Android. Try another quality or server.")
            val buffered = java.io.SequenceInputStream(java.io.ByteArrayInputStream(initial, 0, size), fifo)
            val receiver = object : NanoHTTPD(local, 0) {
                override fun serve(session: IHTTPSession): Response {
                    if (session.remoteIpAddress != tv || session.uri != "/$token/video.ts") {
                        return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "")
                    }
                    val response = when (session.method) {
                        Method.HEAD -> newFixedLengthResponse(Response.Status.OK, "video/mpeg", "")
                        Method.GET -> {
                            val range = session.headers["range"]
                            if (range != null && !range.matches(Regex("bytes=0-[0-9]*"))) {
                                return newFixedLengthResponse(Response.Status.RANGE_NOT_SATISFIABLE, "text/plain", "")
                            }
                            if (!received.compareAndSet(false, true)) {
                                return newFixedLengthResponse(Response.Status.SERVICE_UNAVAILABLE, "text/plain", "")
                            }
                            newChunkedResponse(Response.Status.OK, "video/mpeg", buffered)
                        }
                        else -> newFixedLengthResponse(Response.Status.METHOD_NOT_ALLOWED, "text/plain", "")
                    }
                    response.addHeader("transferMode.dlna.org", "Streaming")
                    response.addHeader("contentFeatures.dlna.org", "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000")
                    response.closeConnection(true)
                    return response
                }
            }
            tvServer = receiver
            receiver.start(20_000, true)
            ("http://$local:" + receiver.listeningPort + "/$token/video.ts").also { uri = it }
        } catch (error: Throwable) {
            close()
            throw error
        }
    }

    private fun upstream(url: HttpUrl, range: String?): NanoHTTPD.Response {
        val headers = source.file.headers.filterKeys { !it.equals("Cookie", true) || url.host == source.file.url.host }.toMutableMap()
        if (range != null && range.matches(Regex("bytes=[0-9]+-[0-9]*"))) headers["Range"] = range
        val upstream = publicGet(url, headers)
        try {
            if (!upstream.isSuccessful) throw PlaybackError("The source is unavailable.")
            val type = upstream.header("Content-Type")?.substringBefore(';').orEmpty()
            val actual = upstream.request.url
            if (!source.mp4 && ("mpegurl" in type.lowercase() || actual.encodedPath.endsWith(".m3u8") ||
                    url == rendition.video || url == rendition.audio)) {
                val playlist = upstream.use { it.boundedBytes(1_000_000).decodeToString() }
                val text = rewritePlaylist(playlist, actual, ::remember)
                return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/vnd.apple.mpegurl", text)
            }
            val stream = upstream.body ?: throw PlaybackError("The source returned no video.")
            val data = object : java.io.FilterInputStream(stream.byteStream()) {
                override fun close() { upstream.close() }
            }
            val status = if (upstream.code == 206) NanoHTTPD.Response.Status.PARTIAL_CONTENT else NanoHTTPD.Response.Status.OK
            val result = if (stream.contentLength() >= 0) NanoHTTPD.newFixedLengthResponse(status, type, data, stream.contentLength())
                else NanoHTTPD.newChunkedResponse(status, type, data)
            upstream.header("Content-Range")?.let { result.addHeader("Content-Range", it) }
            return result
        } catch (error: Throwable) {
            upstream.close()
            throw error
        }
    }

    val failed: Boolean get() = done && !success
    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        tvServer?.stop()
        inputServer?.stop()
        runCatching { output?.close() }
        sessionId?.let { runCatching { FFmpegKit.cancel(it) } }
        pipe?.let { runCatching { FFmpegKitConfig.closeFFmpegPipe(it) } }
        File(directory, "captions.srt").delete()
        directory.delete()
    }
}

internal fun rewritePlaylist(text: String, base: HttpUrl, localize: (HttpUrl) -> String): String {
    if (!text.trimStart('\uFEFF', ' ', '\r', '\n').startsWith("#EXTM3U")) throw PlaybackError("Invalid video playlist.")
    rejectProtectedPlaylist(text)
    if (!text.contains("#EXT-X-ENDLIST") && !text.contains("#EXT-X-STREAM-INF:")) throw PlaybackError("Live video is not supported.")
    fun local(address: String): String = localize(publicUrl(base.resolve(address)?.toString().orEmpty()))
    return text.trimStart('\uFEFF').lineSequence().map(String::trim).joinToString("\n") { line ->
        if (line.isEmpty()) line
        else if (line.startsWith('#')) Regex("URI=\"([^\"]+)\"").replace(line) { match ->
            "URI=\"" + local(match.groupValues[1]) + "\""
        }.also {
            if (Regex("(?i)URI\\s*=").containsMatchIn(line) && !line.contains("URI=\"")) throw PlaybackError("Invalid video playlist address.")
        } else local(line)
    }
}

private fun localInterface(tv: String): String {
    if (!privateAddress(tv)) throw PlaybackError("Connect to your Samsung TV first.")
    fun addressInt(bytes: ByteArray) = java.nio.ByteBuffer.wrap(bytes).int
    val target = addressInt(java.net.InetAddress.getByName(tv).address)
    return NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }.flatMap { it.interfaceAddresses }
        .firstNotNullOfOrNull { entry ->
            val address = entry.address as? Inet4Address ?: return@firstNotNullOfOrNull null
            val prefix = entry.networkPrefixLength.toInt()
            if (prefix !in 1..32 || !privateAddress(address.hostAddress.orEmpty())) return@firstNotNullOfOrNull null
            val mask = -1 shl (32 - prefix)
            if ((addressInt(address.address) and mask) == (target and mask)) address.hostAddress else null
        } ?: throw PlaybackError("Connect your phone and TV to the same home Wi-Fi.")
}
