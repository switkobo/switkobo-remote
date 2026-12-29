
package app.tvremote.android

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebSettings
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.Collections
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.atomic.AtomicBoolean
import java.io.InterruptedIOException

internal data class MediaFile(val url: HttpUrl, val title: String, val headers: Map<String, String> = emptyMap())
internal data class Rendition(val video: HttpUrl, val height: Int, val audio: HttpUrl? = null)
internal data class SourceTrack(val url: HttpUrl, val label: String)
internal data class VideoSource(val file: MediaFile, val qualities: List<Rendition>,
    val subtitles: List<SourceTrack>, val mp4: Boolean) {
    fun choose(height: Int) = qualities.lastOrNull { it.height <= height } ?: qualities.first()
}

internal fun parseMedia(file: MediaFile, manifest: String): VideoSource {
    if (!manifest.trimStart('\uFEFF', ' ', '\r', '\n').startsWith("#EXTM3U")) throw PlaybackError("The source didn’t provide a playable video.")
    rejectProtectedPlaylist(manifest)
    fun attributes(line: String) = Regex("""([A-Z0-9-]+)=("([^"]*)"|[^,]*)""")
        .findAll(line.substringAfter(':')).associate { it.groupValues[1] to it.groupValues[2].trim('"') }
    fun resolve(link: String) = publicUrl(file.url.resolve(link)?.toString() ?: throw PlaybackError("The video playlist has an invalid link."))
    val rows = manifest.lineSequence().map(String::trim).filter(String::isNotEmpty).toList()
    val media = rows.filter { it.startsWith("#EXT-X-MEDIA:") }.map(::attributes)
    val choices = rows.zipWithNext().mapNotNull { (tag, address) ->
        if (!tag.startsWith("#EXT-X-STREAM-INF:") || address.startsWith('#')) return@mapNotNull null
        val meta = attributes(tag)
        val height = meta["RESOLUTION"]?.substringAfter('x')?.toIntOrNull() ?: 0
        if (height > 1080 || (meta["CODECS"]?.contains("avc", ignoreCase = true) == false)) return@mapNotNull null
        val audio = media.filter { it["TYPE"] == "AUDIO" && it["GROUP-ID"] == meta["AUDIO"] && it["URI"] != null }
        val selectedAudio = audio.firstOrNull { it["DEFAULT"] == "YES" } ?: audio.firstOrNull()
        Rendition(resolve(address), height, selectedAudio?.get("URI")?.let(::resolve))
    }.sortedBy(Rendition::height).distinctBy(Rendition::height)
    if (choices.isEmpty() && (rows.any { it.startsWith("#EXT-X-STREAM-INF:") } || rows.none { it.startsWith("#EXTINF:") }))
        throw PlaybackError("The video has no compatible quality.")
    val renditions = choices.ifEmpty {
        listOf(Rendition(file.url, Regex("""(?:^|/|s)(\d{3,4})p(?:[/._-]|$)""").find(file.url.encodedPath)
            ?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it <= 1080 } ?: 0))
    }
    return VideoSource(file, renditions, media.filter { it["TYPE"] == "SUBTITLES" && it["URI"] != null }
        .take(16).map { SourceTrack(resolve(it.getValue("URI")), (it["NAME"] ?: "Subtitles").take(60)) }, false)
}

internal fun rejectProtectedPlaylist(text: String) {
    if (text.lineSequence().any { (it.startsWith("#EXT-X-KEY:") || it.startsWith("#EXT-X-SESSION-KEY:")) &&
            !it.substringAfter(':').split(',').any { field -> field.trim() == "METHOD=NONE" } }) {
        throw PlaybackError("This video uses protected playback.")
    }
}

internal class SourceResolver(private val context: Context) {
    suspend fun open(raw: String, title: String, season: Int = -1, episode: Int = -1,
        discoveryTimeout: Long = 45_000, onStage: (String) -> Unit = {}): VideoSource {
        val url = moviePage(publicUrl(raw))
        val path = url.encodedPath.lowercase()
        if (path.endsWith(".m3u8") || path.endsWith(".mp4")) {
            return withContext(Dispatchers.IO) {
                publicGet(url).use { response ->
                    if (!response.isSuccessful) throw PlaybackError("The video link is unavailable.")
                    val file = MediaFile(response.request.url, title)
                    if (path.endsWith(".mp4")) VideoSource(file, listOf(Rendition(file.url, 0)), emptyList(), true)
                    else parseMedia(file, response.boundedBytes(1_000_000).decodeToString())
                }
            }
        }
        return withContext(Dispatchers.Main.immediate) {
            val providerOrigin = "https://${url.host}"
            val server = when (url.host) {
                "cinejoy.pk", "www.cinejoy.pk" -> "Server 1"
                "movy.sx", "www.movy.sx" -> "Server 2"
                "aether.st" -> "Server 3"
                else -> "The video server"
            }
            val diagnostics = StreamDiscovery(server)
            val alive = AtomicBoolean(true)
            fun stage(message: String) {
                Handler(Looper.getMainLooper()).post { if (alive.get()) onStage(message) }
            }
            val manifests = Collections.synchronizedMap(LinkedHashMap<String, VideoSource>())
            val tracks = Collections.synchronizedMap(LinkedHashMap<String, SourceTrack>())
            val aetherTitle = if (url.host == "aether.st" && season in 0..999 && episode in 1..9999)
                Regex("^/media/tmdb-tv-([1-9][0-9]{0,9})(?:-[a-zA-Z0-9-]+)?$").matchEntire(url.encodedPath)
                else null
            val aetherId = aetherTitle?.groupValues?.get(1)
            val aetherEpisode = java.util.concurrent.atomic.AtomicReference<Pair<String, String>?>()
            var protected = false
            val view = WebView(context)
            val providerRequests = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
            try {
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
                    !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
                    throw PlaybackError("Update Android System WebView to open video pages, or use a direct HTTPS video link.")
                // Deleting navigator.serviceWorker breaks provider startup before a
                // playlist is requested. Preserve its API and block worker access
                // at the native network boundary instead (available since API 24).
                ServiceWorkerController.getInstance().apply {
                    serviceWorkerWebSettings.apply {
                        blockNetworkLoads = true
                        allowFileAccess = false
                        allowContentAccess = false
                        cacheMode = WebSettings.LOAD_NO_CACHE
                    }
                    setServiceWorkerClient(object : ServiceWorkerClient() {
                        override fun shouldInterceptRequest(request: WebResourceRequest) = blocked()
                    })
                }
                val sandbox = context.assets.open("playback/source-sandbox.js").bufferedReader().use { it.readText() }
                WebViewCompat.addDocumentStartJavaScript(view, sandbox, setOf("*"))
                if (url.host in setOf("cinejoy.pk", "www.cinejoy.pk")) {
                    installCinejoyStreamRequest(view, providerOrigin, providerRequests, diagnostics)
                }
                view.settings.javaScriptEnabled = true
                view.settings.domStorageEnabled = true
                view.settings.mediaPlaybackRequiresUserGesture = false
                view.settings.allowFileAccess = false
                view.settings.allowContentAccess = false
                view.settings.blockNetworkLoads = false
                view.settings.setSupportMultipleWindows(false)
                view.settings.javaScriptCanOpenWindowsAutomatically = false
                view.settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
                CookieManager.getInstance().setAcceptThirdPartyCookies(view, false)
                view.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                        request.isForMainFrame && request.url.host != url.host
                    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                        if (request.method != "GET") return blocked()
                        return try {
                            val target = publicUrl(request.url.toString())
                            if (Regex("""\.(ts|m4s|mp4|webm)(?:$|/)""", RegexOption.IGNORE_CASE).containsMatchIn(target.encodedPath)) return blocked()
                            val browserHeaders = request.requestHeaders.filterKeys {
                                it.equals("Referer", true) || it.equals("Origin", true) || it.equals("User-Agent", true) || it.equals("Accept", true)
                            }
                            val headers = if (request.isForMainFrame) browserHeaders.toMutableMap()
                                else streamPageHeaders(url, target, browserHeaders).toMutableMap()
                            CookieManager.getInstance().getCookie(target.toString())?.let { headers["Cookie"] = it }
                            // Aether redirects an opaque player request to its HLS master playlist.
                            val streamRedirect = url.host == "aether.st" && !request.isForMainFrame &&
                                target.host == "cflul.bw1.workers.dev" && target.encodedPath.startsWith("/vid/")
                            val requestHeaders = if (streamRedirect) headers.withoutCredentials() else headers
                            sourcePageRequest(request.isForMainFrame, alive::get,
                                retrying = { stage("Retrying $server…") }) { client ->
                                publicGet(target, requestHeaders, redirects = streamRedirect, client = client).use { response ->
                                    if (request.isForMainFrame) diagnostics.page.set(response.code.toString())
                                    if (response.code in 300..399) return@sourcePageRequest blocked()
                                    val actual = response.request.url
                                    val mime = response.header("Content-Type").orEmpty().substringBefore(';').ifBlank { "application/octet-stream" }
                                    val playlist = mime.contains("mpegurl", ignoreCase = true) || actual.encodedPath.endsWith(".m3u8", ignoreCase = true)
                                    if (playlist) diagnostics.playlist.set(response.code.toString())
                                    if (mime.startsWith("video/") || mime.startsWith("audio/") || mime.startsWith("image/") ||
                                        mime.startsWith("font/")) return@sourcePageRequest blocked()
                                    val data = response.boundedBytes(6_000_000)
                                    if (request.isForMainFrame && response.isSuccessful) stage("Finding video on $server…")
                                    if (response.isSuccessful) {
                                        if (aetherId != null && target.host in listOf("api.themoviedb.org", "db.wecollege.net") &&
                                            target.encodedPath == "/3/tv/$aetherId/season/$season") {
                                            runCatching {
                                                val details = org.json.JSONObject(data.decodeToString())
                                                val chosen = details.optJSONArray("episodes")?.objects()
                                                    ?.firstOrNull { it.optInt("episode_number") == episode }
                                                val seasonId = details.optString("id")
                                                val episodeId = chosen?.optString("id").orEmpty()
                                                val numeric = Regex("[1-9][0-9]{0,9}")
                                                if (numeric.matches(seasonId) && numeric.matches(episodeId)) aetherEpisode.set(seasonId to episodeId)
                                            }
                                        }
                                        response.headers("Set-Cookie").forEach { cookie ->
                                            Handler(Looper.getMainLooper()).post { CookieManager.getInstance().setCookie(target.toString(), cookie) }
                                        }
                                        if (playlist) {
                                            val file = MediaFile(actual, title, requestHeaders)
                                            runCatching { parseMedia(file, data.decodeToString()) }.onFailure { error ->
                                                diagnostics.playlistError.set(error as? PlaybackError)
                                            }.onSuccess { found ->
                                                synchronized(manifests) { if (manifests.size < 32) manifests[actual.toString()] = found }
                                            }
                                        } else if ((mime == "text/vtt" || target.encodedPath.endsWith(".srt")) &&
                                            !Regex("thumb|sprite", RegexOption.IGNORE_CASE).containsMatchIn(target.encodedPath)) {
                                            synchronized(tracks) {
                                                if (tracks.size < 16) tracks[target.toString()] = SourceTrack(target, target.encodedPath.substringAfterLast('/').take(60))
                                            }
                                        }
                                    }
                                    if (streamRedirect) return@sourcePageRequest blocked() // The native relay uses the final playlist URL.
                                    val returned = response.headers.toMultimap().filterKeys { it.lowercase() !in
                                        listOf("content-encoding", "content-length", "set-cookie", "transfer-encoding") }
                                        .mapValues { it.value.joinToString(", ") }.toMutableMap()
                                    if (mime == "text/html") {
                                        val key = returned.keys.firstOrNull { it.equals("content-security-policy", true) } ?: "Content-Security-Policy"
                                        val restrictions = "connect-src https:; worker-src 'none'; frame-src https:; object-src 'none'; form-action 'none'"
                                        returned[key] = returned[key]?.let { "$it, $restrictions" } ?: restrictions
                                    }
                                    WebResourceResponse(mime, null, response.code, response.message.ifBlank { "Response" }, returned, ByteArrayInputStream(data))
                                }
                                }
                        } catch (error: Exception) {
                            if (request.isForMainFrame) diagnostics.page.set(if (error is InterruptedIOException) "timeout" else error.javaClass.simpleName)
                            else if (request.url.path.orEmpty().endsWith(".m3u8", ignoreCase = true))
                                diagnostics.playlist.set(error.javaClass.simpleName)
                            blocked()
                        }
                    }
                }
                onStage("Connecting to $server…")
                view.loadUrl(url.toString())
                val deadline = android.os.SystemClock.elapsedRealtime() + discoveryTimeout
                var foundAt = 0L
                var lastProbe = 0L
                var lastClick = 0L
                var episodeOpened = aetherId == null
                while (android.os.SystemClock.elapsedRealtime() < deadline) {
                    val now = android.os.SystemClock.elapsedRealtime()
                    val pageStatus = diagnostics.page.get()
                    if (pageStatus != "pending" && !pageStatus.startsWith("2")) throw diagnostics.failure(episodeOpened)
                    if (!episodeOpened) {
                        val ids = aetherEpisode.get()
                        if (ids != null) {
                            manifests.clear()
                            tracks.clear()
                            episodeOpened = true
                            view.loadUrl(url.newBuilder().addPathSegment(ids.first).addPathSegment(ids.second).build().toString())
                        }
                        delay(250)
                        continue
                    }
                    if (protected) throw PlaybackError("This video uses protected playback.")
                    if (now - lastProbe > 1700) {
                        val click = now - lastClick > 6000
                        lastProbe = now
                        if (click) lastClick = now
                        view.evaluateJavascript("""(() => {
                            const videos = [...document.querySelectorAll('video')];
                            if(videos.some(video => video.mediaKeys)) return true;
                            for(const video of videos){video.muted=true;video.play().catch(()=>{});}
                            if($click && !videos.length) {
                               const play=[...document.querySelectorAll('button,[role=button]')].find(b=>/^(play|play video|watch now|watch movie)$/i.test((b.textContent||b.getAttribute('aria-label')||'').trim()));
                               if(play)play.click();
                            }
                            return false;
                        })()""") { protected = it == "true" }
                    }
                    val options = synchronized(manifests) { manifests.values.toList() }
                    if (options.isNotEmpty()) {
                        if (foundAt == 0L) foundAt = now
                        if (options.any { it.qualities.size > 1 } || now - foundAt > 1700) {
                            val best = options.maxBy { it.qualities.size * 2 + if (it.qualities.first().height > 0) 1 else 0 }
                            val sameHost = options.filter { it.file.url.host == best.file.url.host }
                            val qualities = if (best.qualities.size > 1) best.qualities else
                                sameHost.flatMap { it.qualities }.distinctBy { it.height }.sortedBy { it.height }
                            return@withContext best.copy(qualities = qualities,
                                subtitles = (best.subtitles + synchronized(tracks) { tracks.values.toList() }).distinctBy { it.url })
                        }
                    }
                    delay(350)
                }
                throw diagnostics.failure(episodeOpened)
            } finally {
                alive.set(false)
                providerRequests.cancel()
                view.stopLoading()
                view.destroy()
            }
        }
    }

    private fun installCinejoyStreamRequest(view: WebView, origin: String, requests: CoroutineScope, diagnostics: StreamDiscovery) {
        var remaining = 12
        WebViewCompat.addWebMessageListener(view, "cinejoyStreamRequest", setOf(origin)) { _, message, source, isMain, reply ->
            if (!isMain || source.toString().trimEnd('/') != origin) return@addWebMessageListener
            val raw = message.data?.takeIf { it.length <= 4096 } ?: return@addWebMessageListener
            val input = runCatching { JSONObject(raw) }.getOrNull() ?: return@addWebMessageListener
            val id = input.optInt("id", -1)
            val body = runCatching { Base64.decode(input.optString("body"), Base64.DEFAULT) }.getOrNull()
            if (id < 0 || body == null || body.size !in 1..2048 || remaining <= 0) {
                diagnostics.provider.set("400")
                reply.postMessage(json("id" to id, "status" to 400, "body" to "").toString())
                return@addWebMessageListener
            }
            remaining--
            val agent = view.settings.userAgentString
            requests.launch {
                val result = withContext(Dispatchers.IO) { cinejoyStreamRequest(origin, agent, id, body, diagnostics) }
                runCatching { reply.postMessage(result.toString()) }
            }
        }
        val script = context.assets.open("playback/cinejoy-stream.js").bufferedReader().use { it.readText() }
        WebViewCompat.addDocumentStartJavaScript(view, script, setOf(origin))
    }

    private fun cinejoyStreamRequest(origin: String, agent: String, id: Int, body: ByteArray, diagnostics: StreamDiscovery): JSONObject {
        val request = Request.Builder().url("https://api2.wing.st/g").header("Origin", origin)
            .header("Referer", "$origin/").header("User-Agent", agent).header("Accept", "*/*")
            .post(body.toRequestBody("text/plain;charset=UTF-8".toMediaType())).build()
        return runCatching {
            publicNetwork.newCall(request).execute().use { response ->
                diagnostics.provider.set(response.code.toString())
                val code = response.code.takeUnless { it in 300..399 } ?: 502
                json("id" to id, "status" to code, "contentType" to response.header("Content-Type"),
                    "body" to Base64.encodeToString(response.boundedBytes(262_144), Base64.NO_WRAP))
            }
        }.getOrElse {
            diagnostics.provider.set(it.javaClass.simpleName)
            json("id" to id, "status" to 502, "body" to "")
        }
    }

    private fun blocked() = WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
}

internal fun streamPageHeaders(page: HttpUrl, target: HttpUrl, existing: Map<String, String>): Map<String, String> {
    val hasKnownOrigin = page.host in setOf("cinejoy.pk", "www.cinejoy.pk", "movy.sx", "www.movy.sx")
    val isPlaylist = target.encodedPath.endsWith(".m3u8", ignoreCase = true)
    if (!hasKnownOrigin || !isPlaylist) return existing
    // WebView does not always expose the headers it adds to a cross-origin media request.
    val origin = "https://${page.host}"
    return existing.toMutableMap().apply {
        if (keys.none { it.equals("Origin", true) }) put("Origin", origin)
        if (keys.none { it.equals("Referer", true) }) put("Referer", "$origin/")
    }
}

private class StreamDiscovery(private val server: String) {
    val page = AtomicReference("pending")
    val provider = AtomicReference("pending")
    val playlist = AtomicReference("pending")
    val playlistError = AtomicReference<PlaybackError?>()

    fun failure(episodeOpened: Boolean): PlaybackError {
        val pageStatus = page.get()
        val providerStatus = provider.get()
        val playlistStatus = playlist.get()
        Log.w("TVRemotePlayback", "Stream discovery failed: page=$pageStatus provider=$providerStatus playlist=$playlistStatus")
        playlistError.get()?.let { return it }
        val cause = when {
            pageStatus == "timeout" -> "$server didn’t respond in time, even after a retry. Check whether its page opens in your phone’s browser."
            pageStatus != "pending" && !pageStatus.startsWith("2") -> "Couldn’t load the video page ($pageStatus)."
            !episodeOpened -> "This server couldn’t locate the selected episode."
            playlistStatus != "pending" -> "Couldn’t read the video playlist ($playlistStatus)."
            providerStatus.startsWith("2") -> "The server answered, but its player didn’t send a video playlist."
            providerStatus != "pending" -> "The server’s stream request failed ($providerStatus)."
            else -> "The video page opened, but its player didn’t send a video playlist."
        }
        val message = "$cause Try another server."
        if (episodeOpened && playlistStatus == "pending" && pageStatus.startsWith("2")) return MissingPlaylist(message)
        return PlaybackError(message, 502)
    }
}
