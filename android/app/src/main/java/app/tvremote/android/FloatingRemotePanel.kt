package app.tvremote.android

import android.view.HapticFeedbackConstants
import android.view.SoundEffectConstants
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun FloatingRemotePanel(model: TvRemoteModel, dockRight: Boolean, collapse: () -> Unit,
    openRemote: () -> Unit, turnOff: () -> Unit) {
    val dark = when (model.theme) {
        "light" -> false
        "dark" -> true
        else -> isSystemInDarkTheme()
    }
    val view = LocalView.current
    val pulse = {
        if (model.haptics) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        if (model.sounds) view.playSoundEffect(SoundEffectConstants.CLICK)
        Unit
    }
    val send: (String) -> Unit = { pulse(); model.key(it) }
    val context = view.context.applicationContext
    val scope = rememberCoroutineScope()
    var transportBusy by remember { mutableStateOf(false) }
    var transportError by remember { mutableStateOf("") }
    fun playbackKey(key: String) {
        if (transportBusy) return
        pulse()
        transportBusy = true
        transportError = ""
        scope.launch {
            try {
                PhonePlayback.get(context).sendPlaybackKey(key, model)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                transportError = errorText(error)
            } finally {
                transportBusy = false
            }
        }
    }
    val connected = model.state == "connected"
    val status = when {
        connected -> "Connected"
        model.profile == null -> "No TV paired"
        model.state in listOf("connecting", "reconnecting") -> "Connecting…"
        else -> "Disconnected"
    }
    MaterialTheme(colorScheme = remoteColors(dark)) {
        Surface(Modifier.fillMaxSize(), shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.padding(8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    if (!dockRight) CollapseRemote(collapse)
                    Column(Modifier.weight(1f).padding(start = 6.dp, end = 4.dp)) {
                        Text(model.profile?.name ?: "TV Remote", style = MaterialTheme.typography.titleSmall,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(status, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    IconButton(onClick = openRemote,
                        modifier = Modifier.semantics { contentDescription = "Open TV Remote full screen" }) {
                        Art("maximize", Modifier.size(22.dp))
                    }
                    if (dockRight) CollapseRemote(collapse)
                }
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = 4.dp, end = 4.dp, top = 4.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.width(52.dp).remoteLift(dark, CircleShape).clip(CircleShape).remoteFace(dark),
                            horizontalAlignment = Alignment.CenterHorizontally) {
                            HoldButton("Volume up", "plus", connected, pulse) { model.volumeStep("VOLUP") }
                            Text("VOL", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            HoldButton("Volume down", "minus", connected, pulse) { model.volumeStep("VOLDOWN") }
                        }
                        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                            NavigationPad(model.gestureMode, connected, dark, 164.dp, send, model::key)
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            RemoteButton("Power", Modifier.size(48.dp), dark, model.profile != null, CircleShape, onClick = {
                                pulse(); model.power()
                            }) { Art("power", tint = if (dark) Color(0xfffa8297) else Color(0xffc52849)) }
                            RemoteButton("Mute", Modifier.size(48.dp), dark, connected, CircleShape, onClick = { send("MUTE") }) {
                                Art("volume-x")
                            }
                        }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        RemoteButton("Play", Modifier.weight(1f).height(48.dp), dark, connected && !transportBusy,
                            onClick = { playbackKey("PLAY") }) { ButtonLabel("play", "Play") }
                        RemoteButton("Pause", Modifier.weight(1f).height(48.dp), dark, connected && !transportBusy,
                            onClick = { playbackKey("PAUSE") }) { ButtonLabel("pause", "Pause") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        RemoteButton("Back", Modifier.weight(1f).height(48.dp), dark, connected, onClick = { send("RETURN") }) {
                            ButtonLabel("corner-up-left", "Back")
                        }
                        RemoteButton("Home", Modifier.weight(1f).height(48.dp), dark, connected, onClick = { send("HOME") }) {
                            ButtonLabel("house", "Home")
                        }
                    }
                    if (transportError.isNotBlank()) {
                        Text(transportError, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    }
                    if (model.profile != null && !connected && model.state == "disconnected") {
                        TextButton(onClick = model::connect, modifier = Modifier.fillMaxWidth()) { Text("Connect to TV") }
                    } else if (model.profile == null) {
                        TextButton(onClick = openRemote, modifier = Modifier.fillMaxWidth()) { Text("Pair a TV") }
                    }
                }
                TextButton(onClick = turnOff, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("Turn off bubble") }
            }
        }
    }
}

@Composable
private fun CollapseRemote(collapse: () -> Unit) {
    IconButton(onClick = collapse, modifier = Modifier.semantics { contentDescription = "Collapse TV remote" }) {
        Image(painterResource(R.drawable.tv_remote_icon), contentDescription = null, modifier = Modifier.size(36.dp))
    }
}
