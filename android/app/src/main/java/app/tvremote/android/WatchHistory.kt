
package app.tvremote.android

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

internal class WatchHistory(context: Context) {
    private val directory = context.filesDir
    private val file = AtomicFile(File(directory, "android-watch-history.json"))
    private val items = LinkedHashMap<String, JSONObject>()
    private var revision = 0L
    private var warning = ""
    private var readable = true
    init {
        try {
            val saved = JSONObject(file.readFully().decodeToString())
            revision = saved.optLong("revision")
            saved.optJSONArray("entries")?.objects()?.take(160)?.forEach { entry ->
                val key = entry.optString("key")
                if (key.isNotEmpty() && entry.optJSONObject("media") != null && entry.number("duration") > 0) items[key] = entry
            }
        } catch (_: java.io.FileNotFoundException) { }
        catch (_: Exception) { readable = false; warning = "Couldn’t open watch history. The previous file has been kept." }
    }

    fun status() = json("version" to 1, "revision" to revision, "warning" to warning)
    fun rows() = items.values.sortedByDescending { it.optLong("updatedAt") }.map { JSONObject(it.toString()) }
    fun snapshot(): JSONObject = status().put("entries", JSONArray(rows()))
    fun get(key: String) = items[key]?.let { JSONObject(it.toString()) }

    fun record(media: JSONObject, position: Double, duration: Double, quality: Int, ended: Boolean, subtitleLabel: String, delay: Double) {
        if (!readable) return
        val key = media.optString("key")
        val completed = ended || position >= duration * .95 || items[key]?.optBoolean("manualCompleted") == true
        val entry = json("key" to key, "media" to media, "position" to position, "duration" to duration,
            "quality" to quality, "completed" to completed, "updatedAt" to System.currentTimeMillis(),
            "manualCompleted" to (items[key]?.optBoolean("manualCompleted") == true), "subtitleLabel" to subtitleLabel,
            "subtitleDelay" to delay)
        items.remove(key)
        items[key] = entry
        while (items.size > 160) {
            val oldest = items.keys.first()
            items.remove(oldest)
            deleteCaption(oldest)
        }
        save()
    }
    fun manage(action: String, key: String): JSONObject {
        if (!readable) throw PlaybackError(warning)
        when (action) {
            "clear" -> { items.keys.forEach(::deleteCaption); items.clear() }
            "remove" -> { items.remove(key); deleteCaption(key) }
            "watched" -> {
                val item = items[key] ?: throw PlaybackError("This title is no longer in history.")
                item.put("completed", true).put("manualCompleted", true).put("updatedAt", System.currentTimeMillis())
            }
            else -> throw PlaybackError("Unknown history action.")
        }
        save()
        return snapshot()
    }
    private fun save() {
        revision++
        var output: java.io.FileOutputStream? = null
        try {
            output = file.startWrite()
            output.write(json("version" to 1, "revision" to revision, "entries" to JSONArray(items.values)).toString().toByteArray())
            file.finishWrite(output)
            warning = ""
        } catch (_: Exception) {
            output?.let(file::failWrite)
            warning = "Couldn’t save watch history. Check that your phone has free space."
        }
    }
    fun captions(key: String): List<Caption> = runCatching {
        val data = JSONObject(AtomicFile(captionFile(key)).readFully().decodeToString())
        val text = data.optString("srt").takeIf { it.isNotBlank() && it.length <= 2_000_000 } ?: return emptyList()
        listOf(Caption(data.optString("id"), data.optString("label"), text, data.optString("origin"),
            data.optString("language"), data.optString("release")))
    }.getOrDefault(emptyList())
    fun saveCaption(key: String, caption: Caption) {
        val file = AtomicFile(captionFile(key))
        var output: java.io.FileOutputStream? = null
        try {
            output = file.startWrite()
            output.write(caption.publicData().put("srt", caption.srt).toString().toByteArray())
            file.finishWrite(output)
        } catch (_: Exception) { output?.let(file::failWrite) }
    }
    private fun deleteCaption(key: String) { AtomicFile(captionFile(key)).delete() }
    private fun captionFile(key: String): File {
        val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(directory, "subtitle-$hash.json")
    }
}
