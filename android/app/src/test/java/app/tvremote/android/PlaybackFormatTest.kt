package app.tvremote.android

import org.junit.Assert.*
import org.junit.Test

class PlaybackFormatTest {
    private val base = publicUrl("https://video.example/path/master.m3u8")

    @Test fun fallbackUsesTheSameCatalogEpisode() {
        val cinejoy = publicUrl("https://cinejoy.pk/watch/tv/291507/1/2")
        val movy = "https://www.movy.sx/tv/291507/1/2"
        assertEquals(movy, alternateSeriesPage(cinejoy, "291507", 1, 2).toString())
        assertNull(alternateSeriesPage(cinejoy, "291507", 1, 3))
        assertNull(alternateSeriesPage(cinejoy, "291508", 1, 2))
        assertEquals(cinejoy, alternateSeriesPage(publicUrl(movy), "291507", 1, 2))
        assertNull(alternateSeriesPage(publicUrl(movy), "291507", 2, 1))
    }

    @Test fun restoresMissingPlaylistHeadersForKnownProviders() {
        val page = publicUrl("https://cinejoy.pk/watch/movie/123")
        assertEquals(mapOf("Origin" to "https://cinejoy.pk", "Referer" to "https://cinejoy.pk/"),
            streamPageHeaders(page, base, emptyMap()))
        val provided = mapOf("origin" to "https://cinejoy.pk", "Referer" to "https://cinejoy.pk/player")
        assertEquals(provided, streamPageHeaders(page, base, provided))
        assertEquals(mapOf("Origin" to "https://www.movy.sx", "Referer" to "https://www.movy.sx/"),
            streamPageHeaders(publicUrl("https://www.movy.sx/tv/291507/1/1?play=true"), base, emptyMap()))
        assertTrue(streamPageHeaders(page, publicUrl("https://cdn.example/script.js"), emptyMap()).isEmpty())
        assertTrue(streamPageHeaders(publicUrl("https://example.com/movie"), base, emptyMap()).isEmpty())
    }

    @Test fun choosesAnAvailableResolutionAndMatchingAudio() {
        val source = parseMedia(MediaFile(base, "Test"), """
            #EXTM3U
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",DEFAULT=YES,URI="audio/index.m3u8"
            #EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",URI="subtitles.m3u8"
            #EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,CODECS="avc1.4d401f",AUDIO="aud",SUBTITLES="subs"
            480/index.m3u8
            #EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS="avc1.640029",AUDIO="aud"
            720/index.m3u8
            #EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="hvc1.2"
            1080/index.m3u8
        """.trimIndent())
        assertEquals(listOf(480, 720), source.qualities.map(Rendition::height))
        assertEquals("https://video.example/path/720/index.m3u8", source.choose(1080).video.toString())
        assertEquals("https://video.example/path/audio/index.m3u8", source.choose(480).audio.toString())
        assertEquals("English", source.subtitles.single().label)
        assertEquals(480, source.choose(360).height)
    }

    @Test fun localizesEverySegmentAndRejectsUnsafePlaylists() {
        val result = rewritePlaylist("""
            #EXTM3U
            #EXT-X-MAP:URI="init.mp4"
            #EXTINF:6,
            part.m4s
            #EXT-X-ENDLIST
        """.trimIndent(), base) { "/local/" + it.pathSegments.last() }
        assertTrue(result.contains("URI=\"/local/init.mp4\""))
        assertTrue(result.contains("\n/local/part.m4s\n"))
        assertThrows(PlaybackError::class.java) {
            rewritePlaylist("#EXTM3U\n#EXTINF:6,\nhttps://192.168.0.1/clip\n#EXT-X-ENDLIST", base) { "/local" }
        }
        assertThrows(PlaybackError::class.java) {
            rewritePlaylist("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXT-X-ENDLIST", base) { "/local" }
        }
    }

    @Test fun subtitlesShiftWithSeekAndDelay() {
        val srt = toSrt("WEBVTT\n\n00:01.000 --> 00:02.000\nOld cue\n\n00:05.000 --> 00:07.000\n<i>New cue</i>\n", -4.5)
        assertEquals("1\n00:00:00,500 --> 00:00:02,500\nNew cue\n\n", srt)
    }
}
