
package app.tvremote.android

import android.util.Base64
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONArray
import org.json.JSONObject
import org.jsoup.Jsoup
import java.util.LinkedHashMap

internal fun json(vararg values: Pair<String, Any?>) = JSONObject().apply {
    values.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) }
}
internal fun JSONArray.objects() = (0 until length()).mapNotNull(::optJSONObject)
internal fun JSONObject.number(key: String): Double = optDouble(key, 0.0).takeIf(Double::isFinite) ?: 0.0

internal class PlaybackCatalog {
    private val base = "https://www.themoviedb.org/".toHttpUrl()
    private val posterHost = "https://image.tmdb.org/t/p/".toHttpUrl()
    private val items = LinkedHashMap<String, JSONObject>()
    private val imageCache = LinkedHashMap<String, String>()
    private val idPattern = Regex("[1-9][0-9]{0,9}")
    private val pathPattern = Regex("^/(movie|tv)/([1-9][0-9]{0,9})(?:-([a-zA-Z0-9-]+))?/?$")
    private val imagePattern = Regex("/[A-Za-z0-9_-]{5,80}\\.(jpg|jpeg|png|webp)", RegexOption.IGNORE_CASE)

    fun request(action: String, input: JSONObject, history: List<JSONObject>): JSONObject {
        val source = input.optString("source", "cinejoy")
        val type = input.optString("type", "all")
        if (source !in listOf("cinejoy", "movy", "aether") || type !in listOf("all", "movie", "tv")) {
            throw PlaybackError("Choose a valid title type and server.")
        }
        val id = input.optString("id")
        return when (action) {
            "search" -> {
                val query = input.optString("query").trim().replace(Regex("\\s+"), " ")
                if (query.length !in 2..100) throw PlaybackError("Enter between 2 and 100 characters for the title.")
                val sections = if (type == "all") listOf("movie", "tv") else listOf(type)
                val matches = sections.flatMap { section ->
                    val url = base.newBuilder().addPathSegments("search/$section").addQueryParameter("query", query).build()
                    rows(document(url.toString()), source).filter { it.optString("type") == section }.take(12)
                }
                json("results" to JSONArray(matches), "query" to query, "type" to type, "source" to source)
            }
            "browse" -> {
                val sections = if (type == "all") listOf("movie", "tv") else listOf(type)
                val popular = sections.flatMap { rows(document(base.toString() + it), source).take(if (type == "all") 6 else 12) }
                val recent = sections.flatMap {
                    rows(document(base.toString() + if (it == "movie") "movie/now-playing" else "tv/on-the-air"), source)
                        .take(if (type == "all") 6 else 12)
                }
                val seen = history.mapNotNull { it.optJSONObject("media")?.optString("id") }.toSet()
                val recommendations = if (history.isEmpty()) emptyList() else sections.flatMap {
                    rows(document(base.toString() + "$it/top-rated"), source)
                }.filterNot { it.optString("id") in seen || (popular + recent).any { pick -> pick.optString("id") == it.optString("id") } }.take(8)
                json("source" to source, "type" to type, "popular" to JSONArray(popular), "recent" to JSONArray(recent),
                    "recommended" to JSONArray(recommendations), "recommendationBasis" to if (recommendations.isEmpty()) 0 else seen.size)
            }
            "details" -> {
                val item = item(id, source, type, history)
                val path = item.optString("metadataPath").ifBlank { "/$type/$id" }
                if (type == "tv" || item.optString("synopsis").isBlank()) {
                    val doc = document(base.resolve(path + if (type == "tv") "/seasons" else "")!!.toString())
                    val canonical = doc.selectFirst("link[rel=canonical]")?.absUrl("href")?.toHttpUrl()?.encodedPath
                    val normalized = canonical?.removeSuffix("/seasons")?.takeIf { pathPattern.matches(it) } ?: path
                    item.put("metadataPath", normalized)
                    item.put("synopsis", doc.selectFirst(".overview p")?.text()?.take(1800)
                        ?: doc.selectFirst("meta[property=og:description]")?.attr("content")?.take(1800)
                        ?: item.optString("synopsis"))
                    if (type == "tv") {
                        val seasons = doc.select(".season_wrapper h2 a[href*=/season/]").mapNotNull { node ->
                            val number = node.attr("href").substringAfterLast('/').toIntOrNull() ?: return@mapNotNull null
                            json("id" to number.toString(), "number" to number, "name" to node.text())
                        }.distinctBy { it.optInt("number") }
                        item.put("seasons", JSONArray(seasons))
                    }
                    remember(item)
                }
                JSONObject(item.toString())
            }
            "episodes" -> {
                val item = item(id, source, type, history)
                val season = input.optInt("season", -1)
                if (type != "tv" || season !in 0..999) throw PlaybackError("Choose a season.")
                val path = item.optString("metadataPath").ifBlank { "/tv/$id" }
                val doc = document(base.resolve("$path/season/$season")!!.toString())
                val episodes = doc.select(".episode_list .card[data-url]").mapNotNull { card ->
                    val number = card.attr("data-url").substringAfterLast('/').toIntOrNull()?.takeIf { it in 1..9999 }
                        ?: return@mapNotNull null
                    json("id" to number.toString(), "number" to number,
                        "title" to (card.selectFirst(".episode_title a")?.text() ?: "Episode $number"))
                }.take(500)
                json("season" to season, "episodes" to JSONArray(episodes))
            }
            "poster" -> poster(item(id, source, type, history), input.optString("size") == "large")
            else -> throw PlaybackError("Unknown catalog action.", 404)
        }
    }

    private fun document(address: String) = publicGet(publicUrl(address)).use { response ->
        if (!response.isSuccessful) throw PlaybackError("Couldn’t reach the movie catalog. Try again.", 503)
        Jsoup.parse(response.boundedBytes(6_000_000).decodeToString(), response.request.url.toString())
    }

    private fun rows(doc: org.jsoup.nodes.Document, source: String): List<JSONObject> =
        doc.select("[data-object-id] a[data-media-type]:has(h2), .card h2 a[href^=/movie/], .card h2 a[href^=/tv/]").mapNotNull { title ->
            val coords = pathPattern.matchEntire(title.attr("href").substringBefore('?')) ?: return@mapNotNull null
            val (_, type, id, slug) = coords.groupValues
            val name = title.text().take(180).ifBlank { return@mapNotNull null }
            val card = title.closest("div[data-object-id], .card") ?: return@mapNotNull null
            val image = card.selectFirst(".poster img, .image img, img")
            val file = listOf("data-src", "src", "srcset").asSequence().mapNotNull { field ->
                image?.attr(field)?.split(' ', ',')?.firstOrNull()?.substringAfterLast('/')?.let { "/$it" }
            }.firstOrNull(imagePattern::matches).orEmpty()
            val year = Regex("(?:18|19|20|21)[0-9]{2}").find(card.selectFirst(".release_date, .content p, .title span")?.text().orEmpty())?.value.orEmpty()
            val rating = card.selectFirst("[data-percent]")?.attr("data-percent")?.toDoubleOrNull()
            val slugPart = if (slug.isBlank()) "" else "-$slug"
            val result = json("id" to id, "type" to type, "source" to source, "title" to name, "year" to year,
                "synopsis" to card.selectFirst(".overview p, .overview, p")?.text()?.take(1800).orEmpty(),
                "rating" to rating?.takeIf { it in 0.1..100.0 }?.let { json("source" to "tmdb", "value" to it / 10) },
                "poster" to file.isNotEmpty(), "posterFile" to file, "metadataPath" to "/$type/$id$slugPart", "genres" to JSONArray())
            if (source == "aether") result.put("page", "https://aether.st/media/tmdb-$type-$id$slugPart")
            remember(result)
            result
        }.distinctBy { it.optString("type") + ":" + it.optString("id") }.take(40)

    @Synchronized private fun remember(item: JSONObject) {
        items[key(item.optString("id"), item.optString("source"), item.optString("type"))] = JSONObject(item.toString())
        while (items.size > 180) items.remove(items.keys.first())
    }

    fun withMetadata(media: JSONObject): JSONObject {
        val cached = synchronized(this) {
            items[key(media.optString("id"), media.optString("source"), media.optString("type"))]?.let { JSONObject(it.toString()) }
        } ?: return media
        media.keys().forEach { cached.put(it, media.get(it)) }
        return cached
    }

    private fun item(id: String, source: String, type: String, history: List<JSONObject>): JSONObject {
        if (!idPattern.matches(id) || type !in listOf("movie", "tv")) throw PlaybackError("Choose a title.")
        val cached = synchronized(this) { items[key(id, source, type)]?.let { JSONObject(it.toString()) } }
        return cached ?: history.asSequence().mapNotNull { it.optJSONObject("media") }
            .firstOrNull { it.optString("id") == id && it.optString("type") == type }
            ?.let { JSONObject(it.toString()) } ?: throw PlaybackError("Search for this title again.", 404)
    }

    private fun poster(item: JSONObject, large: Boolean): JSONObject {
        val file = item.optString("posterFile")
        if (!imagePattern.matches(file)) throw PlaybackError("Poster unavailable.", 404)
        val address = posterHost.resolve((if (large) "w342" else "w185") + file)!!
        synchronized(imageCache) { imageCache[address.toString()]?.let { return json("image" to it) } }
        val image = publicGet(address).use { response ->
            val type = response.header("Content-Type")?.substringBefore(';')
            if (!response.isSuccessful || type !in listOf("image/jpeg", "image/png", "image/webp")) throw PlaybackError("Poster unavailable.", 404)
            "data:$type;base64," + Base64.encodeToString(response.boundedBytes(512_000), Base64.NO_WRAP)
        }
        synchronized(imageCache) {
            imageCache[address.toString()] = image
            while (imageCache.size > 24) imageCache.remove(imageCache.keys.first())
        }
        return json("image" to image)
    }

    private fun key(id: String, source: String, type: String) = "$source:$type:$id"
}
