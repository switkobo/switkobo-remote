package app.tvremote.android

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.HapticFeedbackConstants
import android.view.SoundEffectConstants
import android.webkit.ValueCallback
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.sp
import com.caverock.androidsvg.SVG
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RemoteApp(model: TvRemoteModel, dark: Boolean, addTile: () -> Unit,
    floatingRemote: Boolean, toggleFloatingRemote: (Boolean) -> Unit,
    chooseSubtitle: (ValueCallback<Array<android.net.Uri>>) -> Unit) {
    var screen by rememberSaveable { mutableStateOf("remote") }
    var sheet by rememberSaveable { mutableStateOf("") }
    var confirmForget by rememberSaveable { mutableStateOf(false) }
    val host = remember { SnackbarHostState() }
    val notices = rememberCoroutineScope()
    var noticeJob by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    val view = LocalView.current
    val pulse = {
        if (model.haptics) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        if (model.sounds) view.playSoundEffect(SoundEffectConstants.CLICK)
        Unit
    }
    val key: (String) -> Unit = { pulse(); model.key(it) }
    val closePlayback = { model.playbackPage = false; model.shareLink = null }
    LaunchedEffect(model.notice) {
        val message = model.notice
        if (message.isNotEmpty()) {
            model.notice = ""
            noticeJob?.cancel()
            noticeJob = notices.launch {
                launch { host.showSnackbar(message, duration = SnackbarDuration.Short) }
                delay(2800)
                host.currentSnackbarData?.dismiss()
            }
        }
    }
    BackHandler(!model.playbackPage && screen != "remote") { screen = "remote" }
    LaunchedEffect(model.remoteOpenCount) {
        if (model.remoteOpenCount > 0) { screen = "remote"; sheet = ""; confirmForget = false }
    }
    LaunchedEffect(model.playbackPage) { if (model.playbackPage) sheet = "" }
    Scaffold(contentWindowInsets = WindowInsets.safeDrawing, snackbarHost = { SnackbarHost(host) },
        containerColor = MaterialTheme.colorScheme.background) { insets ->
        Box(Modifier.fillMaxSize().padding(insets).consumeWindowInsets(insets), contentAlignment = Alignment.TopCenter) {
            when {
                model.playbackPage -> PlaybackPage(model, dark, closePlayback, chooseSubtitle)
                screen == "settings" -> Settings(model, { screen = "remote" }, { sheet = it }, addTile,
                    { confirmForget = true }, floatingRemote, toggleFloatingRemote)
                else -> RemoteScreen(model, dark, key, pulse, { screen = "settings" }, { sheet = it }, volumeAvailable = sheet.isEmpty())
            }
        }
    }
    if (sheet.isNotEmpty() && !model.playbackPage) {
        ModalBottomSheet(onDismissRequest = { sheet = "" }, containerColor = MaterialTheme.colorScheme.background) {
            Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                val title = when (sheet) {
                    "connect" -> "Connect a TV"
                    "keyboard" -> "TV keyboard"
                    "apps" -> "App shortcuts"
                    else -> "More controls"
                }
                ScreenHeader(title, "x", "Close") { sheet = "" }
                when (sheet) {
                    "connect" -> TvSetup(model) { sheet = "" }
                    "keyboard" -> TvKeyboard(model)
                    "apps" -> AppsSheet(model, pulse)
                    else -> MoreControls(model.state == "connected", dark, key)
                }
            }
        }
    }
    if (confirmForget) AlertDialog(onDismissRequest = { confirmForget = false },
        title = { Text("Forget TV pairing?") },
        text = { Text("The TV will ask for approval the next time you connect.") },
        confirmButton = { TextButton(onClick = { confirmForget = false; model.forgetPairing() }) { Text("Forget pairing") } },
        dismissButton = { TextButton(onClick = { confirmForget = false }) { Text("Cancel") } })
}

@Composable
private fun RemoteScreen(model: TvRemoteModel, dark: Boolean, key: (String) -> Unit, pulse: () -> Unit,
    settings: () -> Unit, open: (String) -> Unit, volumeAvailable: Boolean) {
    val connected = model.state == "connected"
    val tv = model.profile
    if (tv == null) {
        Column(Modifier.fillMaxSize().padding(18.dp)) {
            ScreenHeader("TV Remote", "settings", "Settings", settings)
            Column(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Image(androidx.compose.ui.res.painterResource(R.drawable.tv_remote_icon), null, Modifier.size(78.dp))
                Spacer(Modifier.height(22.dp))
                Text("Connect your TV", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                Text("For Samsung and LG webOS TVs. Use the same Wi-Fi and approve the connection on your TV.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                Spacer(Modifier.height(20.dp))
                Button(onClick = { open("connect") }, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) { Text("Connect a TV") }
            }
        }
        return
    }
    Column(Modifier.widthIn(max = 460.dp).fillMaxSize().padding(horizontal = 15.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            RemoteButton(if (connected) "Turn off TV" else "Wake TV", Modifier.size(50.dp), dark,
                shape = CircleShape, enabled = model.state != "connecting",
                onClick = { pulse(); model.power() }) { Art("power", tint = Color(0xffee607d)) }
            RemoteButton(tv.name, Modifier.weight(1f).heightIn(min = 55.dp), dark, shape = CircleShape, raised = false,
                onClick = { open("connect") }) {
                Column(Modifier.padding(horizontal = 10.dp, vertical = 5.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(tv.name, fontSize = 13.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium,
                            letterSpacing = (-0.15).sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false))
                        Art("chevron-down", Modifier.size(13.dp))
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Art(if (connected) "wifi" else "wifi-off", Modifier.size(12.dp))
                        Text(when (model.state) {
                            "connected" -> "Connected on your network"
                            "connecting" -> model.status
                            "reconnecting" -> "Waiting for TV"
                            else -> "Connect to TV"
                        }, fontSize = 10.sp, lineHeight = 13.sp, fontWeight = FontWeight.Normal,
                            letterSpacing = 0.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            RemoteButton("Settings", Modifier.size(50.dp), dark, shape = CircleShape, onClick = settings) { Art("settings") }
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val viewport = maxHeight
            val padLimit = (viewport - if (viewport < 640.dp) 396.dp else 408.dp).coerceIn(192.dp, 290.dp)
            val navigationSize = minOf(padLimit, maxWidth - 64.dp)
            val controlGap = 10.dp
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = viewport)
                .padding(top = 8.dp, bottom = 20.dp)) {
                val spacing = if (viewport < 640.dp) 10.dp else 15.dp
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((name, code) in listOf("Menu" to "MENU", "Input" to "SOURCE", "Exit" to "EXIT", "Guide" to "GUIDE")) {
                        RemoteButton(name, Modifier.weight(1f).height(48.dp), dark, connected, RoundedCornerShape(16.dp),
                            onClick = { key(code) }) {
                            Text(name, fontSize = 13.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.sp)
                        }
                    }
                }
                Spacer(Modifier.height(spacing))
                val apps = featuredApps.map(model::featured).let { presets ->
                    presets + model.shortcuts.filter { saved -> presets.none { it.id == saved.id } }
                }
                apps.chunked(2).forEachIndexed { index, row ->
                    if (index > 0) Spacer(Modifier.height(8.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (app in row) {
                            RemoteButton(app.name, Modifier.weight(1f).height(48.dp), dark, connected,
                                onClick = { pulse(); model.launchApp(app) }) {
                                if (app.brand.isNotEmpty()) Brand(app, dark)
                                else Text(app.name, Modifier.padding(horizontal = 10.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
                Spacer(Modifier.height(9.dp))
                PlaybackEntry { pulse(); model.playbackPage = true }
                Spacer(Modifier.height(14.dp))
                Spacer(Modifier.weight(1f))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    RemoteButton("Mute", Modifier.size(52.dp), dark, connected, CircleShape,
                        onClick = { key("MUTE") }) { Art("volume-x") }
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        Row(Modifier.clip(CircleShape).remoteFace(dark, recessed = true, darkBase = 0xff202020, lightBase = 0xffe7e7e7)
                            .padding(horizontal = 3.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            ModeButton("Navigation stick", "joystick", !model.gestureMode, dark) { pulse(); model.preferences("gesture", false) }
                            ModeButton("Touchpad", "hand", model.gestureMode, dark) { pulse(); model.preferences("gesture", true) }
                            ModeButton("More controls", null, false, dark) { pulse(); open("more") }
                        }
                    }
                }
                Spacer(Modifier.height(controlGap))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.width(52.dp).height(navigationSize)) {
                        Column(Modifier.fillMaxWidth().weight(1f)
                            .remoteLift(dark, CircleShape).clip(CircleShape).remoteFace(dark)
                            .padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.SpaceBetween) {
                            HoldButton("Volume up", "plus", connected && volumeAvailable, pulse) { model.volumeStep("VOLUP") }
                            Text("VOL", fontSize = 10.sp, lineHeight = 12.sp, fontWeight = FontWeight.Normal,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                            HoldButton("Volume down", "minus", connected && volumeAvailable, pulse) { model.volumeStep("VOLDOWN") }
                        }
                        Spacer(Modifier.height(controlGap))
                        RemoteButton("YouTube search", Modifier.fillMaxWidth().height(52.dp), dark,
                            shape = RoundedCornerShape(17.dp), onClick = {
                                pulse()
                                model.store.prefs.edit().putString("keyboard-target", "youtube").apply()
                                open("keyboard")
                            }) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Art("keyboard", Modifier.size(20.dp))
                                Text("Search", fontSize = 11.sp, lineHeight = 12.sp, fontWeight = FontWeight.Medium)
                            }
                        }
                    }
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        NavigationPad(model.gestureMode, connected, dark, padLimit, key, model::key)
                    }
                }
                Spacer(Modifier.height(18.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    RemoteButton("Back", Modifier.weight(1f).height(52.dp), dark, connected, onClick = { key("RETURN") }) {
                        ButtonLabel("corner-up-left", "Back")
                    }
                    RemoteButton("Home", Modifier.weight(1f).height(52.dp), dark, connected, onClick = { key("HOME") }) {
                        ButtonLabel("house", "Home")
                    }
                }
            }
        }
    }
}

@Composable
internal fun ScreenHeader(title: String, icon: String, label: String, action: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        IconButton(onClick = action, modifier = Modifier.semantics { contentDescription = label }) { Art(icon) }
    }
}

@Composable
internal fun ButtonLabel(icon: String, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Art(icon, Modifier.size(21.dp))
        Text(label, fontWeight = FontWeight.Medium, letterSpacing = 0.sp)
    }
}

@Composable
private fun ModeButton(label: String, icon: String?, selected: Boolean, dark: Boolean, onClick: () -> Unit) {
    if (selected) {
        RemoteButton(label, Modifier.size(54.dp, 48.dp), dark, shape = CircleShape, onClick = onClick) {
            if (icon != null) Art(icon, Modifier.size(20.dp))
        }
    } else {
        Box(Modifier.size(54.dp, 48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
            if (icon == null) Text("123", fontSize = 13.sp) else Art(icon, Modifier.size(20.dp))
        }
    }
}

@Composable
private fun PlaybackEntry(onClick: () -> Unit) {
    Surface(onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(18.dp)) {
        Row(Modifier.padding(horizontal = 14.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Art("tv", Modifier.size(22.dp))
            Text("Play on TV", Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.sp)
            Art("chevron-right", Modifier.size(16.dp), MaterialTheme.colorScheme.onSurface.copy(alpha = .5f))
        }
    }
}

internal fun Modifier.remoteFace(dark: Boolean, recessed: Boolean = false,
    darkBase: Long = 0xff292929, lightBase: Long = 0xfffcfcfc) = drawWithCache {
    val highlight = if (dark) 0x18ffffff else 0xeeffffff
    val top = if (dark) Color(0x06ffffff) else Color(0x50ffffff)
    val bottom = if (dark) Color(0x32000000) else Color(0x12000000)
    val linear = Brush.verticalGradient(if (recessed) listOf(bottom, top) else listOf(top, bottom), endY = size.height)
    val y = if (recessed) size.height else 0f
    val glow = if (size.width > 0f && size.height > 0f) {
        // Match the web remote's broad elliptical highlight and full-height shading.
        ShaderBrush(android.graphics.RadialGradient(size.width / 2, y, size.height * .81f,
            intArrayOf(highlight.toInt(), 0x00ffffff), null, android.graphics.Shader.TileMode.CLAMP).apply {
            setLocalMatrix(android.graphics.Matrix().apply {
                setScale(size.width / (size.height * 2), 1f, size.width / 2, y)
            })
        })
    } else null
    val base = Color(if (dark) darkBase else lightBase)
    onDrawBehind {
        drawRect(base)
        drawRect(linear)
        glow?.let { drawRect(it) }
    }
}

internal fun Modifier.remoteLift(dark: Boolean, shape: Shape, pressed: Boolean = false, pad: Boolean = false): Modifier {
    val contact = Color.Black.copy(alpha = if (dark) if (pressed) .32f else .43f else .074f)
    val ambient = Color.Black.copy(alpha = if (dark) if (pressed) .24f else .36f else if (pressed) .08f else .13f)
    val radius = if (pressed) 3.dp else if (pad) 16.dp else 9.dp
    val offset = if (pressed) 2.dp else if (pad) 9.dp else 5.dp
    return dropShadow(shape, Shadow(2.dp, contact, offset = DpOffset(0.dp, (if (pressed) 1 else 2).dp)))
        .dropShadow(shape, Shadow(radius, ambient, offset = DpOffset(0.dp, offset)))
}

@Composable
internal fun RemoteButton(label: String, modifier: Modifier, dark: Boolean, enabled: Boolean = true,
    shape: Shape = RoundedCornerShape(19.dp), raised: Boolean = true,
    onClick: () -> Unit, content: @Composable () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val pressed by interactions.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) .985f else 1f, spring(), label = "Button press")
    val depth = modifier.graphicsLayer {
        scaleX = scale; scaleY = scale; translationY = if (pressed) 1.5.dp.toPx() else 0f
    }.alpha(if (enabled) 1f else .55f).remoteLift(dark, shape, pressed).clip(shape)
    Box((if (raised) depth.remoteFace(dark) else depth.background(MaterialTheme.colorScheme.surfaceVariant))
        .clickable(interactionSource = interactions, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) { content() }
}

@Composable
internal fun HoldButton(label: String, icon: String, enabled: Boolean, feedback: () -> Unit, command: suspend () -> Boolean) {
    val interactions = remember { MutableInteractionSource() }
    val pressed by interactions.collectIsPressedAsState()
    val current by rememberUpdatedState(command)
    val currentFeedback by rememberUpdatedState(feedback)
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var held by remember { mutableStateOf(false) }
    var job by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    fun stop() { job?.cancel(); job = null; held = false }
    LaunchedEffect(enabled) { if (!enabled) stop() }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) stop() }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); job?.cancel() }
    }
    Box(Modifier.size(48.dp).clip(CircleShape).alpha(if (enabled) 1f else .5f)
        .background(if (held || pressed) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent)
        .pointerInput(enabled) {
            if (!enabled) return@pointerInput
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                if (down.isConsumed) return@awaitEachGesture
                down.consume(); stop(); held = true; currentFeedback()
                job = scope.launch { repeatVolume(send = { current() }) }
                try {
                    while (true) {
                        val event = awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (!change.pressed || change.isConsumed || event.changes.any { it.id != down.id && it.pressed } ||
                            change.position.x !in 0f..size.width.toFloat() || change.position.y !in 0f..size.height.toFloat()) {
                            change.consume(); break
                        }
                        change.consume()
                    }
                } finally { stop() }
            }
        }
        .clickable(interactionSource = interactions, indication = null, enabled = enabled, role = Role.Button,
            onClick = { currentFeedback(); scope.launch { current() } })
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) { Art(icon) }
}

private fun direction(offset: Offset): String =
    if (abs(offset.x) > abs(offset.y)) if (offset.x < 0) "LEFT" else "RIGHT"
    else if (offset.y < 0) "UP" else "DOWN"

@Composable
internal fun NavigationPad(touch: Boolean, enabled: Boolean, dark: Boolean, padLimit: androidx.compose.ui.unit.Dp, command: (String) -> Unit,
    repeatCommand: (String) -> Unit) {
    var offset by remember { mutableStateOf(Offset.Zero) }
    var held by remember { mutableStateOf<String?>(null) }
    val send by rememberUpdatedState(command)
    val repeat by rememberUpdatedState(repeatCommand)
    val x by animateFloatAsState(offset.x, spring(), label = "Stick X")
    val y by animateFloatAsState(offset.y, spring(), label = "Stick Y")
    LaunchedEffect(held, enabled, touch) {
        val key = held
        if (key != null && enabled && !touch) {
            delay(300)
            while (true) { repeat(key); delay(115) }
        }
    }
    BoxWithConstraints(Modifier.widthIn(max = padLimit).fillMaxWidth().aspectRatio(1f)
        .alpha(if (enabled) 1f else .57f).remoteLift(dark, CircleShape, pad = true)
        .clip(CircleShape).remoteFace(dark, recessed = !touch, darkBase = 0xff232323, lightBase = 0xfff8f8f8)
        .pointerInput(enabled, touch) {
            if (!enabled) return@pointerInput
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                val origin = down.position
                val center = Offset(size.width / 2f, size.height / 2f)
                val fromCenter = origin - center
                if (fromCenter.getDistance() > size.width / 2f) return@awaitEachGesture
                down.consume()
                val deadZone = size.width * .082f
                val initial = if (fromCenter.getDistance() > size.width * .235f) direction(fromCenter) else "ENTER"
                var moved = false
                var final = Offset.Zero
                var completed = false
                try {
                    while (true) {
                        val event = awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (event.changes.any { it.id != down.id && it.pressed } || change.isConsumed) break
                        final = change.position - origin
                        if (final.getDistance() >= deadZone) moved = true
                        if (!change.pressed) { completed = true; change.consume(); break }
                        if (!touch && moved) {
                            val distance = final.getDistance()
                            offset = if (distance == 0f) Offset.Zero else final * (minOf(distance, size.width * .16f) / distance)
                            val next = if (distance >= deadZone) direction(final) else null
                            if (next != held && next != null) send(next)
                            held = next
                        }
                        change.consume()
                    }
                    if (completed) {
                        if (touch) send(if (moved) direction(final) else "ENTER")
                        else if (!moved) send(initial)
                    }
                } finally {
                    held = null
                    offset = Offset.Zero
                }
            }
        }, contentAlignment = Alignment.Center) {
        val pad = maxWidth
        if (touch) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(7.dp),
                modifier = Modifier.semantics(mergeDescendants = true) {
                    contentDescription = "Touchpad. Swipe to navigate. Tap to select."
                    if (enabled) onClick("Select on TV") { send("ENTER"); true }
                }) {
                Art("hand", Modifier.size(34.dp))
                Text("Swipe to navigate", fontSize = 14.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.sp)
                Text("Tap to select", fontSize = 12.sp, fontWeight = FontWeight.Normal, letterSpacing = 0.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            val edge = pad * .08f
            PadTarget("Up", "chevron-up", Modifier.align(Alignment.TopCenter).padding(top = edge), enabled) { send("UP") }
            PadTarget("Left", "chevron-left", Modifier.align(Alignment.CenterStart).padding(start = edge), enabled) { send("LEFT") }
            PadTarget("Right", "chevron-right", Modifier.align(Alignment.CenterEnd).padding(end = edge), enabled) { send("RIGHT") }
            PadTarget("Down", "chevron-down", Modifier.align(Alignment.BottomCenter).padding(bottom = edge), enabled) { send("DOWN") }
            RemoteButton("Select", Modifier.size(pad * .4f).graphicsLayer { translationX = x; translationY = y },
                dark, enabled, CircleShape, onClick = { send("ENTER") }) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("OK", fontSize = 21.sp, fontWeight = FontWeight.SemiBold)
                    if (pad > 210.dp) Text("Push to move", fontSize = 9.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun PadTarget(label: String, icon: String, modifier: Modifier, enabled: Boolean, onClick: () -> Unit) {
    Box(modifier.size(48.dp).clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) { Art(icon) }
}

@Composable
internal fun Art(name: String, modifier: Modifier = Modifier.size(23.dp), tint: Color = MaterialTheme.colorScheme.onSurface) {
    SvgImage("icons/$name.svg", modifier, tint)
}

@Composable
private fun Brand(app: TvApp, dark: Boolean) {
    val asset = if (app.brand == "youtube" && dark) "youtube-dark" else app.brand
    val tint = when (app.brand) {
        "primevideo" -> Color(0xff00a8df)
        "disneyplus" -> MaterialTheme.colorScheme.onSurface
        else -> null
    }
    val width = when (app.brand) {
        "netflix" -> 88.dp
        "disneyplus" -> 70.dp
        else -> 100.dp
    }
    SvgImage("brands/$asset.svg", Modifier.size(width, 30.dp), tint)
}

@Composable
private fun SvgImage(asset: String, modifier: Modifier, tint: Color?) {
    val context = LocalContext.current
    val bitmap = remember(context, asset) {
        runCatching {
            context.assets.open(asset).use { input ->
                val svg = SVG.getFromInputStream(input).apply { setDocumentWidth("100%"); setDocumentHeight("100%") }
                val bounds = svg.documentViewBox
                val height = (256f * ((bounds?.height() ?: 24f) / (bounds?.width() ?: 24f))).toInt().coerceIn(16, 512)
                Bitmap.createBitmap(256, height, Bitmap.Config.ARGB_8888).also { svg.renderToCanvas(Canvas(it)) }.asImageBitmap()
            }
        }.getOrNull()
    }
    if (bitmap != null) Image(bitmap, null, modifier, contentScale = ContentScale.Fit,
        colorFilter = tint?.let { ColorFilter.tint(it) })
    else Spacer(modifier)
}
