package app.tvremote.android

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

@Composable
internal fun Settings(model: TvRemoteModel, back: () -> Unit, open: (String) -> Unit,
    addTile: () -> Unit, forget: () -> Unit, floatingRemote: Boolean, toggleFloatingRemote: (Boolean) -> Unit) {
    val context = LocalContext.current
    val version = remember(context) { context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty() }
    Column(Modifier.fillMaxSize().padding(horizontal = 18.dp)) {
        ScreenHeader("Settings", "arrow-left", "Back to remote", back)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)) {
            SettingsGroup("TV connection") {
                SettingsRow(model.profile?.name ?: "Connect a TV", "tv") { open("connect") }
                Preference("Reconnect automatically", model.reconnect) { model.preferences("reconnect", it) }
                if (model.profile != null) {
                    if (model.state == "disconnected" || model.state == "reconnecting") {
                        SettingsRow("Connect to TV", "wifi", model::connect)
                    }
                    SettingsRow("Forget TV pairing", "x", forget)
                }
            }
            SettingsGroup("Preferences") {
                Text("Color scheme", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), fontWeight = FontWeight.SemiBold)
                Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    for ((value, label) in listOf("system" to "Device", "dark" to "Dark", "light" to "Light")) {
                        FilterChip(selected = model.theme == value, onClick = { model.setThemeChoice(value) },
                            label = { Text(label) })
                    }
                }
                Preference("Haptic feedback", model.haptics) { model.preferences("haptics", it) }
                Preference("Soft clicks", model.sounds) { model.preferences("sounds", it) }
                SettingsRow("Add Quick Settings tile", "grid-2x2", addTile)
            }
            SettingsGroup("Tools") {
                Preference("Floating remote", floatingRemote, toggleFloatingRemote)
                Text(if (floatingRemote) "Switch to another app to use the bubble."
                    else "Keep TV controls within reach while using other apps.",
                    Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                SettingsRow("App shortcuts", "grid-2x2") { model.refreshApps(); open("apps") }
                SettingsRow("TV keyboard", "keyboard") { open("keyboard") }
                SettingsRow("Open Play on TV", "film") { model.playbackPage = true }
            }
            Text("TV Remote · $version", Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun SettingsGroup(title: String, content: @Composable ColumnScope.() -> Unit) {
    Text(title, style = MaterialTheme.typography.titleSmall)
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surface) {
        Column(Modifier.fillMaxWidth().padding(vertical = 5.dp), content = content)
    }
}

@Composable
private fun SettingsRow(label: String, icon: String, action: () -> Unit) {
    Surface(onClick = action, color = Color.Transparent) {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Art(icon, Modifier.size(20.dp))
            Text(label, Modifier.weight(1f))
            Art("chevron-right", Modifier.size(16.dp))
        }
    }
}

@Composable
private fun Preference(label: String, checked: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = change,
            modifier = Modifier.semantics { contentDescription = label })
    }
}

@Composable
internal fun TvSetup(model: TvRemoteModel, close: () -> Unit) {
    val profile = model.profile
    var address by rememberSaveable(profile?.address) { mutableStateOf(profile?.address.orEmpty()) }
    var name by rememberSaveable(profile?.address) { mutableStateOf(profile?.name.orEmpty()) }
    var mac by rememberSaveable(profile?.address) { mutableStateOf(profile?.mac.orEmpty()) }
    var brand by rememberSaveable(profile?.address) { mutableStateOf(profile?.brand ?: "samsung") }
    var submitted by rememberSaveable { mutableStateOf(false) }
    var validation by rememberSaveable { mutableStateOf("") }
    var manual by rememberSaveable { mutableStateOf(profile != null) }
    val status = if (model.state == "connected") "Connected on your network" else model.status
    if (status.isNotBlank()) Text(status, color = MaterialTheme.colorScheme.onSurfaceVariant)
    LaunchedEffect(model.state, submitted) {
        if (submitted && model.state == "connected") close()
    }
    Button(onClick = model::scan, enabled = !model.scanning,
        modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) {
        if (model.scanning) CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
        else Text("Find TVs on my network")
    }
    model.devices.forEach { found ->
        SettingsRow(found.name + " · " + found.address, "tv") {
            submitted = true
            model.select(found)
        }
    }
    if (!manual) {
        TextButton(onClick = { manual = true }) { Text("Enter TV address") }
        Text("Keep your phone and TV on the same Wi-Fi. Select Allow on your TV the first time you connect.",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    Text("TV brand", style = MaterialTheme.typography.labelLarge)
    if (profile != null && brand != profile.brand) Text("Changing brands resets app shortcuts and requires approval on the selected TV.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        for ((value, label) in listOf("samsung" to "Samsung", "lg" to "LG webOS")) {
            FilterChip(selected = brand == value, onClick = { brand = value; validation = "" },
                label = { Text(label) }, modifier = Modifier.weight(1f), enabled = model.state != "connecting")
        }
    }
    if (brand == "lg") Text("For LG webOS TVs, including the LM63 series. Turn on LG Connect Apps if your TV has that setting, then approve this remote on the TV.",
        color = MaterialTheme.colorScheme.onSurfaceVariant)
    OutlinedTextField(address, { address = it.take(15); validation = "" }, Modifier.fillMaxWidth(),
        label = { Text("TV IP address") }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
    OutlinedTextField(name, { name = it.take(60) }, Modifier.fillMaxWidth(),
        label = { Text("TV name") }, singleLine = true)
    OutlinedTextField(mac, { mac = it.take(17); validation = "" }, Modifier.fillMaxWidth(),
        label = { Text("MAC address (optional)") }, singleLine = true)
    if (validation.isNotBlank()) Text(validation, color = MaterialTheme.colorScheme.error)
    Text(if (brand == "lg") "To wake LG, enter the TV’s Wi-Fi MAC address and enable Mobile TV On or TV On With Mobile. Availability varies by model."
        else "The MAC address is only needed to wake the TV. Some Samsung TVs require Power On with Mobile to be enabled.",
        color = MaterialTheme.colorScheme.onSurfaceVariant)
    Button(onClick = {
        val ip = address.trim()
        val normalized = normalizeMac(mac)
        when {
            !privateAddress(ip) -> validation = "Enter the TV’s private Wi-Fi address, such as 192.168.0.25."
            normalized == null -> validation = "Enter six pairs of letters or numbers, or leave the MAC address blank."
            else -> { submitted = true; model.select(TvProfile(ip, name.trim().ifEmpty { if (brand == "lg") "LG webOS TV" else "Samsung TV" }, normalized, brand)) }
        }
    }, enabled = model.state != "connecting", modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) {
        Text(if (model.state == "connecting") "Connecting…" else "Connect")
    }
}

@Composable
internal fun TvKeyboard(model: TvRemoteModel) {
    var destination by rememberSaveable {
        mutableStateOf(model.store.prefs.getString("keyboard-target", "tv").orEmpty())
    }
    val youtube = destination == "youtube"
    var code by rememberSaveable(model.profile?.address) { mutableStateOf("") }
    var text by model::keyboardDraft
    var feedback by rememberSaveable { mutableStateOf("") }
    var speechOpen by rememberSaveable { mutableStateOf(false) }
    val keyboard = LocalSoftwareKeyboardController.current
    val recognition = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        speechOpen = false
        if (result.resultCode == Activity.RESULT_OK) {
            val spoken = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull { it.isNotBlank() }
            if (spoken != null) {
                text = spoken.take(2000)
                feedback = if (youtube) "Review the words, then search on YouTube."
                    else "Review the words, then send them to the TV."
            } else feedback = "No words were returned. Try dictating again or type your text."
        }
    }
    val connected = model.state == "connected"
    LaunchedEffect(model.youtubeLinked) { if (model.youtubeLinked) code = "" }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        for ((value, label) in listOf("tv" to "TV keyboard", "youtube" to "YouTube")) {
            FilterChip(selected = destination == value, onClick = {
                destination = value
                model.store.prefs.edit().putString("keyboard-target", value).apply()
                feedback = ""
                model.clearYoutubeMessage()
            }, enabled = !model.youtubeBusy && !speechOpen,
                label = { Text(label) }, modifier = Modifier.weight(1f))
        }
    }
    if (youtube) {
        Text(if (model.youtubeLinked) "Keep YouTube open on the TV. Type or dictate here, then search."
            else "Link YouTube once to search from this phone, without the laptop.")
        if (!model.youtubeLinked) {
            Text("On ${model.profile?.name ?: "your TV"}, open YouTube’s Settings and choose Add a device or Link with TV code. Enter its 12-digit TV code here.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (connected) TextButton(onClick = { model.launchApp(model.featured(featuredApps.first())) },
                enabled = !model.youtubeBusy) { Text("Open YouTube on TV") }
            TextField(code, { code = it.take(20) }, Modifier.fillMaxWidth(), label = { Text("YouTube TV code") },
                singleLine = true, enabled = !model.youtubeBusy,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                shape = MaterialTheme.shapes.large,
                colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent))
            Button(onClick = { keyboard?.hide(); model.linkYoutube(code) },
                enabled = model.profile != null && youtubePairingCode(code) != null && !model.youtubeBusy,
                modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) {
                Text(if (model.youtubeBusy) "Linking YouTube…" else "Link YouTube")
            }
            Text("Use the TV code, not the sign-in code. Your phone and TV need internet access.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (model.youtubeMessage.isNotEmpty()) KeyboardFeedback(model.youtubeMessage)
            return
        }
    } else {
        Text("Open Search on the TV, then type or dictate here.")
        Text(if (model.keyboardActive) "The TV is ready for text."
            else "Some TV apps ignore remote typing. For YouTube, use the YouTube tab above.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    TextField(text, { text = it.take(2000); feedback = ""; model.clearYoutubeMessage() }, Modifier.fillMaxWidth(),
        label = { Text(if (youtube) "Search YouTube" else "Text to send") },
        enabled = !model.youtubeBusy, minLines = 2, maxLines = 4, shape = MaterialTheme.shapes.large,
        keyboardOptions = KeyboardOptions(imeAction = if (youtube) ImeAction.Search else ImeAction.Default),
        keyboardActions = KeyboardActions(onSearch = {
            if (youtube && model.youtubeLinked && !model.youtubeBusy && text.isNotBlank()) {
                keyboard?.hide()
                feedback = ""
                model.searchYoutube(text)
            }
        }),
        colors = TextFieldDefaults.colors(
            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = {
            keyboard?.hide()
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_PROMPT, "What would you like to type on the TV?")
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            feedback = ""
            speechOpen = true
            try { recognition.launch(intent) }
            catch (_: ActivityNotFoundException) {
                speechOpen = false
                feedback = "Voice input isn’t installed on this phone. Try your keyboard’s microphone."
            }
            catch (_: SecurityException) {
                speechOpen = false
                feedback = "The phone’s voice service couldn’t open. Check its microphone permission."
            }
        }, enabled = !speechOpen && !model.youtubeBusy) {
            Art("mic", Modifier.size(20.dp))
            Spacer(Modifier.width(7.dp))
            Text("Dictate")
        }
        Spacer(Modifier.weight(1f))
        if (text.isNotEmpty()) TextButton(onClick = { text = ""; feedback = "" }, enabled = !model.youtubeBusy) { Text("Clear") }
    }
    if (!youtube && !connected) {
        Text(if (model.state in listOf("connecting", "reconnecting")) "Reconnecting to the TV…" else "Connect to your TV to send text.",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (model.state == "disconnected") TextButton(onClick = model::connect) { Text("Reconnect to TV") }
    }
    Button(onClick = {
        keyboard?.hide()
        if (youtube) { feedback = ""; model.searchYoutube(text) }
        else feedback = if (model.text(text)) "Text command sent. Check the TV before sending it again."
            else "Couldn’t send text. Check the TV connection and try again."
    }, enabled = (if (youtube) model.youtubeLinked else connected) && text.isNotBlank() && !speechOpen && !model.youtubeBusy,
        modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) {
        Text(if (youtube) { if (model.youtubeBusy) "Searching YouTube…" else "Search on YouTube" } else "Send to TV")
    }
    if (!youtube) TextButton(onClick = { model.key("ENTER") }, enabled = connected && !speechOpen,
        modifier = Modifier.fillMaxWidth()) { Text("Search / OK on TV") }
    if (youtube && model.youtubeMessage.isNotEmpty()) KeyboardFeedback(model.youtubeMessage)
    if (feedback.isNotEmpty()) KeyboardFeedback(feedback)
    if (youtube) TextButton(onClick = model::unlinkYoutube, enabled = !model.youtubeBusy) { Text("Forget YouTube link") }
}

@Composable
private fun KeyboardFeedback(message: String) {
    Text(message, style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite })
}

@Composable
internal fun AppsSheet(model: TvRemoteModel, pulse: () -> Unit) {
    var custom by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    var id by rememberSaveable { mutableStateOf("") }
    var deepLink by rememberSaveable { mutableStateOf(true) }
    val connected = model.state == "connected"
    val rows = (model.shortcuts + model.installed).distinctBy(TvApp::id)
    if (rows.isEmpty()) Text(if (connected) "The TV hasn’t reported its installed apps. You can add a shortcut by ID."
        else "Connect your TV to see installed apps.")
    for (app in rows.take(40)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { pulse(); model.launchApp(app) }, enabled = connected, modifier = Modifier.weight(1f)) {
                Text(app.name, maxLines = 1)
            }
            val saved = model.shortcuts.any { it.id == app.id }
            TextButton(onClick = { model.updateShortcut(app, !saved) }) { Text(if (saved) "Remove" else "Save") }
        }
    }
    if (!custom) TextButton(onClick = { custom = true }) { Text("Add app by ID") }
    if (custom) {
        OutlinedTextField(name, { name = it.take(60) }, Modifier.fillMaxWidth(), label = { Text("App name") }, singleLine = true)
        OutlinedTextField(id, { id = it.take(160) }, Modifier.fillMaxWidth(), label = { Text("TV app ID") }, singleLine = true)
        Preference("Use standard launch mode", deepLink) { deepLink = it }
        Button(enabled = name.isNotBlank() && validAppId(id.trim()), onClick = {
            model.updateShortcut(TvApp(name.trim(), id.trim(), deepLink), true)
            name = ""; id = ""; custom = false
        }) { Text("Save app shortcut") }
    }
}

@Composable
internal fun MoreControls(connected: Boolean, dark: Boolean, key: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        (1..9).chunked(3).plus(listOf(listOf(0))).forEach { digits ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (digits.size == 1) Spacer(Modifier.weight(1f))
                for (digit in digits) {
                    RemoteButton(digit.toString(), Modifier.weight(1f).height(48.dp), dark, connected,
                        onClick = { key(digit.toString()) }) { Text(digit.toString(), fontWeight = FontWeight.SemiBold) }
                }
                if (digits.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((label, icon, code) in listOf(Triple("Rewind", "rewind", "REWIND"), Triple("Play", "play", "PLAY"),
                Triple("Pause", "pause", "PAUSE"), Triple("Fast forward", "rewind", "FF"))) {
                RemoteButton(label, Modifier.weight(1f).height(48.dp), dark, connected, onClick = { key(code) }) {
                    Art(icon, if (code == "FF") Modifier.size(22.dp).graphicsLayer { scaleX = -1f } else Modifier.size(22.dp))
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((label, code) in listOf("Channel up" to "CHUP", "Channel down" to "CHDOWN", "Info" to "INFO", "Stop" to "STOP")) {
                RemoteButton(label, Modifier.weight(1f).height(52.dp), dark, connected, onClick = { key(code) }) {
                    Text(when (code) { "CHUP" -> "CH +"; "CHDOWN" -> "CH −"; else -> label })
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val colors = listOf("Red" to 0xffd84f5b, "Green" to 0xff369963, "Yellow" to 0xffe1b642, "Blue" to 0xff4782d4)
            colors.forEach { (label, color) ->
                Surface(onClick = { key(label.uppercase()) }, enabled = connected, color = Color(color),
                    shape = MaterialTheme.shapes.large,
                    modifier = Modifier.weight(1f).height(48.dp).semantics { contentDescription = "$label button" }) {}
            }
        }
    }
}
