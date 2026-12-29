package app.tvremote.android

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

internal val lgPermissions = listOf("LAUNCH", "CONTROL_AUDIO", "CONTROL_INPUT_MEDIA_PLAYBACK", "CONTROL_POWER",
    "READ_INSTALLED_APPS",
    "CONTROL_INPUT_TV", "CONTROL_INPUT_JOYSTICK", "CONTROL_INPUT_TEXT", "CONTROL_MOUSE_AND_KEYBOARD")

internal fun lgRegistration(clientKey: String?) = json("id" to "register", "type" to "register", "payload" to
    json("pairingType" to "PROMPT", "forcePairing" to false, "manifest" to
        json("manifestVersion" to 1, "appVersion" to "1.0", "permissions" to JSONArray(lgPermissions))).apply {
        if (!clientKey.isNullOrBlank()) put("client-key", clientKey)
    })

internal data class LgCommand(val uri: String = "", val button: String = "", val mute: Boolean = false)
internal fun lgKey(name: String): LgCommand {
    val methods = mapOf("VOLUP" to "audio/volumeUp", "VOLDOWN" to "audio/volumeDown", "POWER" to "system/turnOff",
        "CHUP" to "tv/channelUp", "CHDOWN" to "tv/channelDown", "PLAY" to "media.controls/play",
        "PAUSE" to "media.controls/pause", "STOP" to "media.controls/stop", "REWIND" to "media.controls/rewind",
        "FF" to "media.controls/fastForward")
    methods[name]?.let { return LgCommand(uri = "ssap://$it") }
    if (name == "MUTE") return LgCommand(mute = true)
    // This remote moves focus with arrows, so OK must activate focus rather
    // than click the Magic Remote cursor's last (possibly hidden) position.
    if (name == "ENTER") return LgCommand(button = "type:button\nname:ENTER\n\n")
    require(name in listOf("UP", "DOWN", "LEFT", "RIGHT", "HOME", "RETURN", "SOURCE", "MENU", "EXIT",
        "GUIDE", "INFO", "RED", "GREEN", "YELLOW", "BLUE") || name.matches(Regex("[0-9]")))
    return LgCommand(button = "type:button\nname:" + (mapOf("RETURN" to "BACK", "SOURCE" to "INPUT")[name] ?: name) + "\n\n")
}

internal fun lgInputUrl(value: String, address: String, secure: Boolean): String {
    val uri = runCatching { URI(value) }.getOrNull()
    require(privateAddress(address) && value.length <= 2048 && uri != null && uri.host == address &&
        uri.scheme == (if (secure) "wss" else "ws") && uri.port == (if (secure) 3001 else 3000) &&
        uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null && uri.path.startsWith("/resources/"))
    return value
}

internal fun lgApp(app: TvApp): TvApp {
    val id = mapOf("youtube" to "youtube.leanback.v4", "netflix" to "netflix", "primevideo" to "amazon",
        "disneyplus" to "com.disney.disneyplus-prod")[app.brand] ?: app.id
    return app.copy(id = id, deepLink = false)
}

internal fun lgApps(payload: JSONObject): List<TvApp> = payload.optJSONArray("apps")?.objects().orEmpty().take(300).mapNotNull {
    val id = it.optString("id")
    val name = it.optString("title", it.optString("name")).trim().take(60)
    if (validAppId(id) && name.isNotBlank()) TvApp(name, id, false) else null
}.distinctBy(TvApp::id)
