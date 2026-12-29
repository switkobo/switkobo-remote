package app.tvremote.android

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.async
import kotlinx.coroutines.CoroutineStart
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class LgRemoteTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val all = mutableListOf<LgRemote>()
    @After fun close() { all.forEach { it.close() }; scope.cancel() }
    private val tv = TvProfile("192.168.0.40", "LG LM63", brand = "lg")
    private val certificate = "a".repeat(64)
    private inner class Fake : LgConnector {
        inner class Channel(val url: String, val certificate: String?, val events: LgEvents) : LgChannel {
            val sent = mutableListOf<String>()
            var focus = 0
            val selections = mutableListOf<Int>()
            var closed = false
            override fun send(text: String): Boolean {
                sent += text
                if (text == "type:button\nname:RIGHT\n\n") focus++
                if (text == "type:button\nname:ENTER\n\n") selections += focus
                if (text == "type:click\n\n") selections += 0 // stationary mouse cursor
                if (text.startsWith("{")) {
                    val request = JSONObject(text)
                    if (request.optString("type") == "request") {
                        val uri = request.optString("uri")
                        val payload = json("returnValue" to (uri != denied))
                        if (uri.endsWith("getPointerInputSocket")) payload.put("socketPath", inputUrl)
                        if (uri.endsWith("getMute")) payload.put("mute", false)
                        if (uri.endsWith("listApps")) payload.put("apps", org.json.JSONArray("""[{"id":"youtube.leanback.v4","title":"YouTube"}]"""))
                        events.message(json("id" to request.getString("id"), "type" to "response", "payload" to payload).toString())
                    }
                }
                return true
            }
            override fun close() { closed = true; events.closed() }
            fun approve() { events.message(json("id" to "register", "type" to "registered", "payload" to json("client-key" to "fixture-client-key")).toString()) }
        }
        var denied = ""
        var inputUrl = "wss://${tv.address}:3001/resources/fixture"
        val channels = mutableListOf<Channel>()
        override fun open(url: String, certificate: String?, events: LgEvents): LgChannel = Channel(url, certificate, events).also { channels += it }
        fun openPointer() { channels.last().events.opened(certificate) }
    }
    private inner class Fixture(val fake: Fake = Fake()) {
        var saved: Pairing? = null
        var port = 0
        var ready = false
        var failure = ""
        var retry = false
        var apps = emptyList<TvApp>()
        val remote = LgRemote(scope, fake, save = { pair, port -> saved = pair; this.port = port },
            ready = { ready = true }, failure = { text, retry -> failure = text; this.retry = retry }, apps = { apps = it }).also { all += it }
        fun connect(pair: Pairing? = null, port: Int = 3001) { remote.connect(tv, pair, port); fake.channels.first().events.opened(certificate) }
        fun approve() { fake.channels.first().approve() }
    }

    @Test fun registrationHasNecessaryPermissionsAndNoHardcodedKey() {
        val payload = lgRegistration(null).getJSONObject("payload")
        assertFalse(payload.has("client-key")); assertEquals("PROMPT", payload.getString("pairingType"))
        val permissions = payload.getJSONObject("manifest").getJSONArray("permissions").toString()
        assertTrue(permissions.contains("CONTROL_INPUT_TEXT")); assertTrue(permissions.contains("CONTROL_MOUSE_AND_KEYBOARD"))
    }
    @Test fun approvalIsRequiredBeforeSavingTheLgKey() {
        val f = Fixture(); f.connect(); assertNull(f.saved); assertFalse(f.ready)
        f.approve(); assertTrue(f.ready); assertEquals("fixture-client-key", f.saved?.token); assertEquals(certificate, f.saved?.certificate); assertEquals(3001, f.port)
    }
    @Test fun savedPairingIsSentOnlyToTheSelectedTv() {
        val f = Fixture(); f.connect(Pairing(certificate, "fixture-client-key"))
        val socket = f.fake.channels.first(); assertEquals("wss://${tv.address}:3001", socket.url)
        assertEquals(certificate, socket.certificate)
        assertEquals("fixture-client-key", JSONObject(socket.sent.first()).getJSONObject("payload").getString("client-key"))
    }
    @Test fun lgNavigationMapsBackAndSelectWithoutSamsungCommands() {
        assertEquals("type:button\nname:BACK\n\n", lgKey("RETURN").button)
        assertEquals("type:button\nname:ENTER\n\n", lgKey("ENTER").button)
        assertEquals("ssap://audio/volumeUp", lgKey("VOLUP").uri)
        assertEquals("ssap://system/turnOff", lgKey("POWER").uri)
        try { lgKey("UNKNOWN"); fail("Accepted unsupported button") } catch (_: IllegalArgumentException) { }
    }
    @Test fun nativeVolumeMuteTypingAndAppListUseLgProtocol() = runBlocking {
        val f = Fixture(); f.connect(); f.approve()
        f.remote.key("VOLUP"); f.remote.key("MUTE"); f.remote.text("Beyoncé & jazz"); f.remote.refreshApps()
        val requests = f.fake.channels.first().sent.map(::JSONObject)
        assertTrue(requests.any { it.optString("uri") == "ssap://audio/volumeUp" })
        assertFalse(requests.first { it.optString("uri") == "ssap://audio/volumeUp" }.has("payload"))
        assertTrue(requests.first { it.optString("uri") == "ssap://audio/setMute" }.getJSONObject("payload").getBoolean("mute"))
        assertEquals("Beyoncé & jazz", requests.first { it.optString("uri").endsWith("insertText") }.getJSONObject("payload").getString("text"))
        assertEquals("youtube.leanback.v4", f.apps.first().id)
    }
    @Test fun commandFailureIsNotReportedAsSuccess() = runBlocking {
        val f = Fixture(); f.fake.denied = "ssap://audio/volumeUp"; f.connect(); f.approve()
        try { f.remote.key("VOLUP"); fail("Failure ignored") } catch (error: LgError) { assertTrue(error.message!!.contains("rejected")) }
    }
    @Test fun pointerIsBoundToTheSelectedAddressPortAndTlsMode() {
        val valid = "wss://${tv.address}:3001/resources/fixture"
        assertEquals(valid, lgInputUrl(valid, tv.address, true))
        for (bad in listOf(valid.replace(tv.address, "192.168.0.41"), valid.replace("wss:", "ws:"), valid.replace(":3001", ":8002"), valid+"?key=fixture", valid.replace("/resources/", "/other/"))) {
            try { lgInputUrl(bad, tv.address, true); fail("Forged input socket accepted") } catch (_: IllegalArgumentException) { }
        }
    }
    @Test fun forgedInputEndpointIsNeverOpened() = runBlocking {
        val f = Fixture(); f.fake.inputUrl = "wss://example.com:3001/resources/fixture"; f.connect(); f.approve()
        try { f.remote.key("UP"); fail("Forged endpoint accepted") } catch (error: LgError) { assertTrue(error.message!!.contains("outside")) }
        assertEquals(1, f.fake.channels.size)
    }
    @Test fun pointerNavigationConnectsOnceAndWritesButtonFrames() = runBlocking {
        val f = Fixture(); f.connect(); f.approve()
        val command = async(start = CoroutineStart.UNDISPATCHED) { f.remote.key("RIGHT") }
        f.fake.openPointer(); command.await(); f.remote.key("ENTER"); f.remote.key("RETURN")
        assertEquals(2, f.fake.channels.size)
        assertEquals(listOf("type:button\nname:RIGHT\n\n", "type:button\nname:ENTER\n\n", "type:button\nname:BACK\n\n"), f.fake.channels.last().sent)
        assertEquals(listOf(1), f.fake.channels.last().selections)
        assertEquals(certificate, f.fake.channels.last().certificate)
    }
    @Test fun fallbackIsOnlyForAnUnpairedTvWithAnUnavailableSecurePort() {
        val f = Fixture(); f.remote.connect(tv, null, 3001); f.fake.channels.first().events.failed(false, true)
        assertEquals(2, f.fake.channels.size); assertTrue(f.fake.channels.first().closed); assertEquals("ws://${tv.address}:3000", f.fake.channels.last().url)
        val saved = Fixture(); saved.remote.connect(tv, Pairing(certificate, "fixture-client-key"), 3001); saved.fake.channels.first().events.failed(true, false)
        assertEquals(1, saved.fake.channels.size); assertTrue(saved.failure.contains("certificate changed")); assertFalse(saved.retry)
    }
    @Test fun pairingDeniedDoesNotPersistCredentials() {
        val f = Fixture(); f.connect(); f.fake.channels.first().events.message("""{"id":"register","type":"error","error":"denied"}""")
        assertNull(f.saved); assertFalse(f.ready); assertTrue(f.failure.contains("declined")); assertFalse(f.retry)
    }
    @Test fun nativeLgDiscoveryUsesValidatedSameTvRendererUrl() {
        val location = "http://${tv.address}:1234/root.xml"
        val xml = """<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><manufacturer>LG Electronics</manufacturer><friendlyName>LG LM63</friendlyName><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/upnp/control/AVTransport1</controlURL></service></device></root>"""
        val result = parseLgDescription(xml, tv.address, location)!!
        assertEquals("lg", result.profile.brand); assertEquals("LG LM63", result.profile.name)
        assertEquals("http://${tv.address}:1234/upnp/control/AVTransport1", result.renderer)
        assertEquals("", parseLgDescription(xml.replace("/upnp/control/AVTransport1", "http://example.com/steal"), tv.address, location)?.renderer)
        assertNull(parseLgDescription("<!DOCTYPE root>"+xml, tv.address, location))
        assertNull(tvHttpUrl("http://127.0.0.1/root.xml", tv.address))
    }
    @Test fun featuredLgAppDefaultsDoNotUseSamsungIds() {
        assertEquals("youtube.leanback.v4", lgApp(featuredApps.first()).id)
        assertEquals("amazon", lgApp(featuredApps.first { it.brand == "primevideo" }).id)
        assertEquals("com.disney.disneyplus-prod", lgApp(featuredApps.last()).id)
    }
}
