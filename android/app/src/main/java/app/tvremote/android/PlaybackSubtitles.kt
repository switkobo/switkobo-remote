
package app.tvremote.android

import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal data class Caption(val id: String, val label: String, val srt: String, val origin: String = "source",
    val language: String = "", val release: String = "") {
    fun publicData() = json("id" to id, "label" to label, "origin" to origin, "language" to language, "release" to release)
}

private val cueTime = Regex("""(?m)^\s*((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})[^\n]*\n""")
internal fun subtitleTime(value: String) = value.replace(',', '.').split(':').fold(0.0) { sum, part ->
    sum * 60 + (part.toDoubleOrNull() ?: return Double.NaN)
}
internal fun timecode(position: Double): String {
    val ms = (position.coerceAtLeast(0.0) * 1000).toLong()
    return "%02d:%02d:%02d,%03d".format(java.util.Locale.ROOT, ms / 3600000, ms / 60000 % 60, ms / 1000 % 60, ms % 1000)
}

internal fun toSrt(value: String, shift: Double = 0.0): String {
    if (value.length > 2_000_000) throw PlaybackError("The subtitle file is too large.")
    val text = value.replace("\r\n", "\n").replace('\r', '\n')
    return buildString {
        var i = 0
        for (block in text.split(Regex("\n[ \t]*\n"))) {
            val match = cueTime.find(block) ?: continue
            val start = subtitleTime(match.groupValues[1]) + shift
            val end = subtitleTime(match.groupValues[2]) + shift
            val cue = block.substring(match.range.last + 1).trim().replace(Regex("<[^>]*>"), "")
            if (!start.isFinite() || !end.isFinite() || end <= 0 || end <= start || cue.isEmpty() || "#xywh=" in cue) continue
            if (++i > 30000) throw PlaybackError("The subtitle file has too many cues.")
            append(i).append('\n').append(timecode(start)).append(" --> ").append(timecode(end)).append('\n')
            append(cue).append("\n\n")
        }
    }
}

internal class PhoneSubtitles(private val store: ConnectionStore) {
    private val service = "https://sub.wyzie.io/".toHttpUrl()
    private data class Hit(val url: okhttp3.HttpUrl, val session: String, val info: JSONObject, val expires: Long)
    private val hits = LinkedHashMap<String, Hit>()

    fun status() = json("version" to 1, "configured" to !store.subtitleKey().isNullOrEmpty(),
        "managed" to false, "language" to store.prefs.getString("subtitle-language", "en"))

    @Synchronized fun configure(input: JSONObject): JSONObject {
        val key = input.optString("key")
        if (key.length > 512 || key.any { it.isWhitespace() }) throw PlaybackError("Enter a valid Wyzie key.")
        if (input.optBoolean("removeKey")) store.saveSubtitleKey("")
        else if (key.isNotBlank()) store.saveSubtitleKey(key)
        if (input.has("language")) {
            val language = input.optString("language")
            if (!language.matches(Regex("[a-z]{2,3}"))) throw PlaybackError("Choose a subtitle language.")
            store.prefs.edit().putString("subtitle-language", language).apply()
        }
        hits.clear()
        return status()
    }

    fun search(session: String, media: JSONObject?, language: String): JSONObject {
        val key = store.subtitleKey()?.takeIf(String::isNotBlank) ?: throw PlaybackError("Add your Wyzie key in Subtitle settings to search online.")
        val tmdbId = media?.optString("id").orEmpty()
        if (!tmdbId.matches(Regex("[1-9][0-9]{0,9}"))) throw PlaybackError("Choose a title from Search to find subtitles, or import a file.")
        if (!language.matches(Regex("[a-z]{2,3}"))) throw PlaybackError("Choose a subtitle language.")
        val url = service.newBuilder().addPathSegment("search").addQueryParameter("id", tmdbId)
            .addQueryParameter("language", language).addQueryParameter("key", key)
            .addQueryParameter("format", "srt,vtt").addQueryParameter("limit", "30")
            .addQueryParameter("sort", "downloads").apply {
                if (media?.optString("type") == "tv") {
                    addQueryParameter("season", media.optInt("season").toString())
                    addQueryParameter("episode", media.optInt("episode").toString())
                }
            }.build()
        val data = publicGet(url, redirects = false).use {
            if (!it.isSuccessful) throw PlaybackError(if (it.code in listOf(401, 403)) "Wyzie rejected the subtitle key. Update it in Subtitle settings."
                else "Subtitle search is unavailable. Try again.")
            it.boundedBytes(2_000_000).decodeToString().trim()
        }
        val rows = if (data.startsWith("[")) JSONArray(data) else JSONObject(data).optJSONArray("results") ?: JSONArray()
        return synchronized(this) {
            val results = rows.objects().take(100).mapNotNull { row ->
                val link = runCatching { publicUrl(row.optString("url")) }.getOrNull() ?: return@mapNotNull null
                if (link.host != service.host || !link.encodedPath.startsWith("/c/") ||
                    row.optString("format").lowercase() !in listOf("srt", "vtt")) return@mapNotNull null
                val id = UUID.randomUUID().toString()
                val hit = json("id" to id, "label" to row.optString("display", "Subtitles").take(80),
                    "language" to row.optString("language").take(12), "release" to row.optString("release", row.optString("fileName")).take(200),
                    "provider" to row.optString("source").take(40), "downloads" to row.optInt("downloadCount"),
                    "hearingImpaired" to row.optBoolean("isHearingImpaired"))
                hits[id] = Hit(link, session, hit, System.currentTimeMillis() + 600_000)
                hit
            }.take(30)
            while (hits.size > 150) hits.remove(hits.keys.first())
            json("results" to JSONArray(results), "language" to language)
        }
    }

    fun download(session: String, id: String): Caption {
        val hit = synchronized(this) { hits[id] }?.takeIf { it.session == session && it.expires > System.currentTimeMillis() }
            ?: throw PlaybackError("This subtitle result expired. Search again.")
        val url = hit.url.newBuilder().setQueryParameter("to", "srt").setQueryParameter("plain", "1").build()
        val body = publicGet(url, redirects = false).use {
            if (!it.isSuccessful) throw PlaybackError("The subtitle couldn’t be downloaded. Try another result.")
            it.boundedBytes(2_000_000).decodeToString()
        }
        val text = toSrt(body).ifBlank { throw PlaybackError("The subtitle file has no usable captions.") }
        return Caption(UUID.randomUUID().toString(), hit.info.optString("label"), text, "search",
            hit.info.optString("language"), hit.info.optString("release"))
    }

    fun source(track: SourceTrack, headers: Map<String, String>): Caption? = runCatching {
        fun get(url: okhttp3.HttpUrl, max: Long) = publicGet(url, headers.filterKeys {
            !it.equals("cookie", true) || url.host == track.url.host
        }, redirects = false).use {
            if (!it.isSuccessful) throw PlaybackError("Subtitle unavailable.")
            it.boundedBytes(max).decodeToString()
        }
        val content = get(track.url, 2_000_000)
        val text = if (content.trimStart().startsWith("#EXTM3U")) {
            buildString {
                var offset = 0.0
                var duration = 0.0
                for (line in content.lineSequence().map(String::trim)) {
                    if (line.startsWith("#EXTINF:")) duration = line.substringAfter(':').substringBefore(',').toDoubleOrNull() ?: 0.0
                    if (line.isBlank() || line.startsWith('#')) continue
                    val url = publicUrl(track.url.resolve(line)?.toString().orEmpty())
                    val chunk = get(url, 350_000)
                    val local = Regex("""LOCAL:([\d:.]+)""").find(chunk)?.groupValues?.get(1)?.let(::subtitleTime) ?: 0.0
                    val mpeg = Regex("""MPEGTS:(\d+)""").find(chunk)?.groupValues?.get(1)?.toDoubleOrNull()
                    append(toSrt(chunk, if (mpeg != null) mpeg / 90000 - local else offset))
                    if (length > 2_000_000) throw PlaybackError("The subtitle file is too large.")
                    offset += duration
                }
            }
        } else toSrt(content)
        text.takeIf(String::isNotBlank)?.let { Caption(UUID.randomUUID().toString(), track.label, it) }
    }.getOrNull()
}
