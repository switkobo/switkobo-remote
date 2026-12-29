
package app.tvremote.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.os.PowerManager
import androidx.core.content.ContextCompat
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal class PhonePlayback(private val app: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val store = ConnectionStore(app)
    private val catalog = PlaybackCatalog()
    private val subtitles = PhoneSubtitles(store)
    private val history = WatchHistory(app)
    private var loadJob: Job? = null
    private var poll: Job? = null
    private var active: Session? = null
    private var last = json("state" to "idle")
    private var serviceWanted = false
    private data class Session(val id: String, val title: String, val page: String, val tv: TvProfile, val item: JSONObject,
        val player: TvPlayback, var position: Double, var requested: Int, var state: String = "loading",
        var message: String = "Opening video…", var busy: Boolean = true, var source: VideoSource? = null,
        var quality: Int = 0, var duration: Double = 0.0, var relay: PhoneMediaRelay? = null, var uri: String? = null,
        var preparing: PhoneMediaRelay? = null, var offset: Double = 0.0, var caption: String = "off", var delay: Double = 0.0,
        var subtitleStatus: String = "loading", val captions: MutableList<Caption> = mutableListOf(),
        var confirmed: Long = 0, var savedAt: Long = 0, var resumeCaption: String = "",
        var suppressed: Boolean = false, var handoff: Boolean = false, var transitionError: String = "",
        var ending: Boolean = false)

    suspend fun request(route: String, data: JSONObject, model: TvRemoteModel): JSONObject = when (route) {
        "state" -> snapshot(model)
        "library" -> history.snapshot()
        "library/manage" -> {
            val action = data.optString("action")
            if (action == "clear" || action == "remove" && active?.item?.optString("key") == data.optString("key")) active?.suppressed = true
            history.manage(action, data.optString("key"))
        }
        "cast/start" -> { start(data, model); snapshot(model) }
        "cast/control" -> { control(data); snapshot(model) }
        "key" -> {
            val key = data.optString("key").removePrefix("KEY_")
            if (key !in listOf("MUTE", "VOLUP", "VOLDOWN")) throw PlaybackError("Unsupported playback key.")
            if (key == "VOLUP" || key == "VOLDOWN") {
                if (!model.volumeStep(key)) throw PlaybackError("The TV did not confirm the volume change.")
            } else model.key(key)
            snapshot(model)
        }
        "subtitles/settings" -> if (data.length() == 0) subtitles.status() else subtitles.configure(data)
        "subtitles/search" -> {
            val session = session(data)
            withContext(Dispatchers.IO) { subtitles.search(session.id, session.item, data.optString("language", "en")) }
        }
        "subtitles/import", "subtitles/download" -> {
            val session = session(data)
            val caption = if (route.endsWith("/download")) withContext(Dispatchers.IO) { subtitles.download(session.id, data.optString("result")) }
            else {
                val label = data.optString("name").take(120)
                if (!label.endsWith(".srt", true) && !label.endsWith(".vtt", true)) throw PlaybackError("Choose an SRT or VTT file.")
                val text = toSrt(data.optString("text")).ifBlank { throw PlaybackError("The file has no usable captions.") }
                Caption(UUID.randomUUID().toString(), label, text, "import")
            }
            if (active !== session) throw PlaybackError("This playback session has ended.", 409)
            if (session.captions.count { it.origin != "source" } >= 8) throw PlaybackError("This session has reached its subtitle file limit.")
            session.captions.add(caption)
            session.subtitleStatus = "ready"
            snapshot(model).put("added", caption.publicData())
        }
        else -> if (route.startsWith("catalog/")) {
            val saved = history.rows()
            withContext(Dispatchers.IO) { catalog.request(route.substringAfter('/'), data, saved) }
        } else throw PlaybackError("This action is unavailable.", 404)
    }

    private fun snapshot(model: TvRemoteModel): JSONObject = json("profile" to model.profile?.let {
        json("name" to it.name, "address" to it.address, "mac" to it.mac, "brand" to it.brand)
    }, "state" to model.state, "message" to model.status, "autoReconnect" to model.reconnect, "paired" to (model.profile != null),
        "shortcuts" to JSONArray(), "apps" to JSONArray(), "cast" to (active?.let(::cast) ?: last),
        "catalog" to json("version" to 3), "library" to history.status(), "subtitles" to subtitles.status(),
        "installation" to json("secure" to true))

    private fun cast(s: Session) = json("id" to s.id, "title" to s.title, "state" to s.state, "message" to s.message,
        "position" to s.position, "duration" to s.duration, "busy" to s.busy, "quality" to s.quality.takeIf { it > 0 },
        "qualities" to JSONArray(s.source?.qualities?.map { it.height }?.filter { it in 1..1080 }.orEmpty()),
        "subtitles" to JSONArray(s.captions.map(Caption::publicData)), "subtitle" to s.caption, "subtitleDelay" to s.delay,
        "subtitleStatus" to s.subtitleStatus, "transitionError" to s.transitionError,
        "historyKey" to s.item.optString("key"), "subtitleMedia" to s.item)

    private fun start(data: JSONObject, model: TvRemoteModel) {
        if (active != null) throw PlaybackError("Stop the current video before starting another.", 409)
        val tv = model.profile?.takeIf { model.state == "connected" } ?: throw PlaybackError("Connect to your TV first.")
        val saved = data.optString("libraryKey").takeIf(String::isNotEmpty)?.let {
            history.get(it) ?: throw PlaybackError("The saved title is no longer in history.", 404)
        }
        val raw = saved?.optJSONObject("media")?.optString("page") ?: data.optString("url")
        val page = publicUrl(raw).toString()
        val item = saved?.optJSONObject("media") ?: catalog.withMetadata(data.optJSONObject("media") ?: mediaFromLink(page))
        val id = item.optString("id")
        val type = item.optString("type", "movie")
        val key = if (id.matches(Regex("[1-9][0-9]{0,9}"))) {
            if (type == "tv") "tv:$id:" + item.optInt("season") + ":" + item.optInt("episode") else "movie:$id"
        } else "link:" + UUID.nameUUIDFromBytes(page.toByteArray())
        val prior = if (data.optBoolean("restart")) null else (saved ?: history.get(key))?.takeUnless { it.optBoolean("completed") }
        val season = item.optInt("season", -1)
        val episode = item.optInt("episode", -1)
        val alternate = if (type == "tv" && (saved != null || data.optJSONObject("media") != null))
            alternateSeriesPage(publicUrl(page), id, season, episode) else null
        val requested = if (saved != null) prior?.optInt("quality", 480) ?: saved.optInt("quality", 480)
            else if (prior != null) prior.optInt("quality", data.optInt("quality", 480)) else data.optInt("quality", 480)
        if (requested !in 1..1080) throw PlaybackError("Choose a supported video quality.")
        item.put("key", key).put("page", page)
        val title = item.optString("title").ifBlank { "Video" }
        item.put("title", title)
        val session = Session(UUID.randomUUID().toString(), title, page, tv, item, TvPlayback(tv.address, tv.brand),
            prior?.number("position") ?: 0.0, requested, resumeCaption = prior?.optString("subtitleLabel").orEmpty(),
            duration = prior?.number("duration") ?: 0.0)
        serviceWanted = true
        try { ContextCompat.startForegroundService(app, Intent(app, PlaybackService::class.java)) }
        catch (_: Exception) {
            serviceWanted = false
            throw PlaybackError("Open TV Remote before starting playback.")
        }
        active = session
        loadJob = scope.launch {
            try {
                val resolver = SourceResolver(app)
                val source = try {
                    resolver.open(page, title, season, episode, discoveryTimeout = if (alternate == null) 45_000 else 30_000) {
                        if (active === session) session.message = it
                    }
                } catch (failure: MissingPlaylist) {
                    if (alternate == null) throw failure
                    val server = if (alternate.host == "cinejoy.pk") "Server 1" else "Server 2"
                    session.message = "Trying $server for this episode…"
                    val backup = resolver.open(alternate.toString(), title, season, episode) {
                        if (active === session) session.message = it
                    }
                    item.put("page", alternate.toString())
                    backup
                }
                session.source = source
                session.message = "Preparing video…"
                val rendition = source.choose(session.requested)
                session.duration = mediaDuration(source, rendition).takeIf { it > 0 } ?: session.duration
                if (session.duration > 0) session.position = session.position.coerceIn(0.0, (session.duration - 1).coerceAtLeast(0.0))
                session.captions.addAll(history.captions(key))
                if (session.resumeCaption.isNotBlank() && session.captions.none { it.label == session.resumeCaption }) {
                    val track = source.subtitles.firstOrNull { it.label == session.resumeCaption }
                    if (track != null) withContext(Dispatchers.IO) {
                        subtitles.source(track, source.file.headers.filterKeys {
                            !it.equals("cookie", true) || track.url.host == source.file.url.host
                        })
                    }?.let(session.captions::add)
                }
                val selected = session.captions.firstOrNull { it.label == session.resumeCaption }
                session.delay = prior?.number("subtitleDelay") ?: 0.0
                transition(session, rendition, session.position, selected, session.delay, false)
                startPolling(session)
                loadCaptions(session, source)
            } catch (e: CancellationException) { throw e }
            catch (e: Throwable) { if (active === session) finish(session, "error", errorText(e), false) }
        }
    }

    private suspend fun mediaDuration(source: VideoSource, rendition: Rendition): Double = withContext(Dispatchers.IO) {
        if (source.mp4) return@withContext 0.0
        val headers = source.file.headers.filterKeys { !it.equals("cookie", true) || rendition.video.host == source.file.url.host }
        publicGet(rendition.video, headers).use { response ->
            if (!response.isSuccessful) throw PlaybackError("The selected quality is no longer available.")
            val manifest = response.boundedBytes(1_000_000).decodeToString()
            rejectProtectedPlaylist(manifest)
            if (!manifest.contains("#EXT-X-ENDLIST")) throw PlaybackError("Live video is not supported.")
            manifest.lineSequence().filter { it.startsWith("#EXTINF:") }
                .sumOf { it.substringAfter(':').substringBefore(',').toDoubleOrNull()?.takeIf(Double::isFinite) ?: 0.0 }
        }
    }

    private suspend fun transition(s: Session, rendition: Rendition, position: Double, caption: Caption?, delayBy: Double, stayPaused: Boolean) {
        val source = s.source ?: throw PlaybackError("The video is still opening.")
        if (active !== s) throw CancellationException()
        s.transitionError = ""
        val previous = s.relay
        val next = PhoneMediaRelay(app, s.tv.address, source, rendition, position, caption, delayBy)
        s.preparing = next
        try {
            val uri = next.start()
            if (s.duration <= 0) s.duration = next.duration
            markHandoff(s)
            s.player.open(uri, s.title, (s.duration - position).coerceAtLeast(0.0), s.uri)
            if (stayPaused) {
                for (i in 0..8) {
                    if (s.player.status().transport == "PLAYING") break
                    delay(200)
                }
                s.player.command("Pause")
            }
            if (active !== s) throw CancellationException()
            s.relay = next
            s.uri = uri
            s.offset = position
            s.position = position
            s.caption = caption?.id ?: "off"
            s.delay = delayBy
            s.quality = rendition.height.takeIf { it > 0 } ?: 0
            s.state = if (stayPaused) "paused" else "buffering"
            s.message = if (stayPaused) "" else "Starting on your TV…"
            s.confirmed = android.os.SystemClock.elapsedRealtime()
            if (previous != null) withContext(Dispatchers.IO) { previous.close() }
        } finally {
            if (s.relay !== next) withContext(NonCancellable + Dispatchers.IO) { next.close() }
            s.preparing = null
            s.busy = false
        }
    }

    private fun markHandoff(s: Session) {
        if (active !== s) throw CancellationException()
        s.handoff = true
    }

    private fun loadCaptions(s: Session, source: VideoSource) {
        scope.launch {
            for (track in source.subtitles.take(8)) {
                val caption = withContext(Dispatchers.IO) { subtitles.source(track, source.file.headers.filterKeys { !it.equals("cookie", true) || track.url.host == source.file.url.host }) }
                if (active !== s) return@launch
                if (caption != null && s.captions.none { it.label == caption.label }) s.captions.add(caption)
                if (s.captions.isNotEmpty()) s.subtitleStatus = "ready"
            }
            if (active === s) s.subtitleStatus = if (s.captions.isEmpty()) "unavailable" else "ready"
        }
    }

    private fun startPolling(s: Session) {
        poll?.cancel()
        poll = scope.launch {
            while (active === s) {
                delay(1500)
                if (s.busy) continue
                val uri = s.uri
                val now = android.os.SystemClock.elapsedRealtime()
                try {
                    val tv = s.player.status()
                    if (active !== s || s.busy || uri != s.uri) continue
                    if (tv.uri.isNotEmpty() && tv.uri != uri) { finish(s, "stopped", "Playback ended on the TV.", false); return@launch }
                    when (tv.transport) {
                        "PLAYING", "PAUSED_PLAYBACK" -> {
                            s.state = if (tv.transport == "PLAYING") "playing" else "paused"
                            s.message = ""
                            s.confirmed = now
                            if (s.duration <= 0) tv.duration?.let { s.duration = it + s.offset }
                            tv.position?.let { s.position = (s.offset + it).coerceAtMost(if (s.duration > 0) s.duration else Double.MAX_VALUE) }
                            checkpoint(s)
                        }
                        "STOPPED", "NO_MEDIA_PRESENT" -> if (s.state in listOf("playing", "paused")) {
                            val ended = s.duration > 0 && s.position >= s.duration - 10
                            finish(s, if (ended) "ended" else "error", if (ended) "Video finished." else "The TV stopped this stream.", false)
                            return@launch
                        }
                    }
                    if (s.relay?.failed == true || now - s.confirmed > 45_000) {
                        finish(s, "error", "The TV didn’t continue playback. Try another quality or server.", false)
                        return@launch
                    }
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) {
                    if (active === s && !s.busy && now - s.confirmed > 45_000) {
                        finish(s, "error", "Lost the TV connection. Check your Wi-Fi and try again.", false)
                        return@launch
                    }
                }
            }
        }
    }

    suspend fun sendPlaybackKey(key: String, model: TvRemoteModel) {
        require(key == "PLAY" || key == "PAUSE")
        val session = active?.takeIf { it.tv.address == model.profile?.address && !it.ending }
        if (session == null) {
            model.key(key)
            return
        }
        control(json("id" to session.id, "action" to if (key == "PLAY") "play" else "pause"))
        loadJob?.join()
        session.transitionError.takeIf(String::isNotBlank)?.let { throw PlaybackError(it) }
    }

    private suspend fun control(input: JSONObject) {
        val s = session(input)
        val action = input.optString("action")
        if (action == "stop") {
            finish(s, "stopped", "Playback stopped.", true)
            return
        }
        if (s.busy || s.state !in listOf("playing", "paused")) throw PlaybackError("Wait for the video to finish preparing.", 409)
        val source = s.source ?: throw PlaybackError("The video is still opening.")
        val position = if (action == "seek") {
            if (s.duration <= 0 || input.optDouble("position").isNaN()) throw PlaybackError("This video has no seekable timeline.")
            input.number("position").coerceIn(0.0, (s.duration - 1).coerceAtLeast(0.0))
        } else s.position
        val rendition = if (action == "quality") source.qualities.firstOrNull { it.height == input.optInt("quality", -1) }
            ?: throw PlaybackError("Choose an available quality.") else source.choose(s.quality.takeIf { it > 0 } ?: s.requested)
        val captionId = if (action == "subtitle") input.optString("subtitle", "off") else s.caption
        val caption = if (captionId == "off") null else s.captions.firstOrNull { it.id == captionId }
            ?: throw PlaybackError("Choose an available subtitle.")
        val delayBy = if (action == "subtitle") input.number("delay").coerceIn(-120.0, 120.0) else s.delay
        if (action !in listOf("pause", "play", "seek", "quality", "subtitle")) throw PlaybackError("Unknown playback action.")
        s.busy = true
        s.handoff = false
        s.transitionError = ""
        loadJob = scope.launch {
            try {
                if (action == "pause" || action == "play") {
                    if (s.player.status().uri != s.uri) throw PlaybackError("Another video is open on the TV.")
                    s.player.command(if (action == "pause") "Pause" else "Play")
                    s.state = if (action == "pause") "paused" else "playing"
                    checkpoint(s, true)
                } else {
                    transition(s, rendition, position, caption, delayBy, s.state == "paused")
                    if (caption != null && caption.origin != "source") history.saveCaption(s.item.optString("key"), caption)
                    checkpoint(s, true)
                }
            } catch (e: CancellationException) { throw e }
            catch (e: Throwable) {
                if (active === s) {
                    if (s.handoff) finish(s, "error", errorText(e), false)
                    else s.transitionError = errorText(e)
                }
            } finally { s.busy = false }
        }
    }

    private fun checkpoint(s: Session, force: Boolean = false, ended: Boolean = false) {
        val now = System.currentTimeMillis()
        if (s.suppressed || s.ending && !force || !force && now - s.savedAt < 5000 || s.duration <= 0 || s.position < 1) return
        s.savedAt = now
        history.record(s.item, s.position, s.duration, s.quality.takeIf { it > 0 } ?: s.requested, ended,
            s.captions.firstOrNull { it.id == s.caption }?.label.orEmpty(), s.delay)
    }

    private fun session(input: JSONObject): Session = active?.takeIf { it.id == input.optString("id") }
        ?: throw PlaybackError("This playback session has ended.", 409)

    private suspend fun finish(s: Session, state: String, reason: String, stopTv: Boolean) {
        if (active !== s || s.ending) return
        s.ending = true
        val current = currentCoroutineContext()[Job]
        val loading = loadJob?.takeIf { it != current }
        loading?.cancel()
        if (poll != current) poll?.cancel()
        checkpoint(s, true, state == "ended")
        last = cast(s).put("state", state).put("message", reason).put("busy", false)
        // Keep the session reserved until the old receiver and sockets have shut down.
        s.busy = true
        withContext(NonCancellable) {
            try {
                val owned = listOfNotNull(s.uri, s.preparing?.uri)
                withContext(Dispatchers.IO) { s.preparing?.close() }
                loading?.join()
                if (stopTv && owned.isNotEmpty() && runCatching { s.player.status().uri in owned }.getOrDefault(false))
                    runCatching { s.player.command("Stop") }
            } finally {
                withContext(Dispatchers.IO) { s.preparing?.close(); s.relay?.close() }
                active = null
                serviceWanted = false
                app.stopService(Intent(app, PlaybackService::class.java))
            }
        }
    }

    fun stopFromService() { active?.let { s -> scope.launch { finish(s, "stopped", "Playback stopped.", true) } } }
    fun needsService() = serviceWanted
    fun serviceEnded() {
        if (serviceWanted) active?.let { s -> scope.launch { finish(s, "error", "Android stopped playback. Open the app and try again.", false) } }
    }

    companion object {
        @Volatile private var instance: PhonePlayback? = null
        fun get(context: Context) = instance ?: synchronized(this) {
            instance ?: PhonePlayback(context.applicationContext).also { instance = it }
        }
    }
}

internal fun errorText(error: Throwable) = if (error is PlaybackError) error.message.orEmpty()
    else "Couldn’t complete the playback request. Try again."

private fun mediaFromLink(page: String): JSONObject {
    val url = publicUrl(page)
    val segments = url.pathSegments
    val provider = when (url.host) {
        "cinejoy.pk", "www.cinejoy.pk" -> "cinejoy"
        "movy.sx", "www.movy.sx" -> "movy"
        "aether.st" -> "aether"
        else -> ""
    }
    if (provider.isBlank()) return json("type" to "link")
    val aether = segments.getOrNull(1)?.let { Regex("^tmdb-(movie|tv)-([0-9]+)(?:-.*)?$").matchEntire(it) }
    val path = if (segments.firstOrNull() == "watch") segments.drop(1) else segments
    val type = aether?.groupValues?.get(1) ?: path.firstOrNull()
    val id = aether?.groupValues?.get(2) ?: path.getOrNull(1)?.substringBefore('-')
    return json("id" to id, "type" to type, "source" to provider, "season" to path.getOrNull(2)?.toIntOrNull(),
        "episode" to path.getOrNull(3)?.toIntOrNull())
}

class PlaybackService : Service() {
    private var lock: PowerManager.WakeLock? = null
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val controller = PhonePlayback.get(this)
        if (intent?.action == "stop") { controller.stopFromService(); return START_NOT_STICKY }
        if (!controller.needsService()) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("playback", "TV playback", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).setAction(MainActivity.OPEN_PLAYBACK)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 0, Intent(this, PlaybackService::class.java).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
        val note = Notification.Builder(this, "playback").setContentTitle("Play on TV").setContentText("Streaming from this phone")
            .setSmallIcon(R.drawable.ic_remote_tile).setContentIntent(open).setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build()).build()
        startForeground(70, note)
        if (lock == null) lock = getSystemService(PowerManager::class.java).newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK, "tvremote:playback").apply { acquire(8 * 60 * 60 * 1000L) }
        return START_NOT_STICKY
    }
    override fun onDestroy() {
        lock?.let { if (it.isHeld) it.release() }
        lock = null
        PhonePlayback.get(this).serviceEnded()
        super.onDestroy()
    }
}
