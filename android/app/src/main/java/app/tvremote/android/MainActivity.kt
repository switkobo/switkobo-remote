package app.tvremote.android

import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.net.Uri
import android.provider.Settings as SystemSettings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.DisposableEffect
import androidx.core.content.ContextCompat
import androidx.compose.ui.graphics.Color
import androidx.core.view.WindowCompat

class MainActivity : ComponentActivity() {
    private val remoteApp get() = application as RemoteApplication
    private val model get() = remoteApp.remote
    private val overlayPermission = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (SystemSettings.canDrawOverlays(this)) startFloatingRemote()
        else model.notice = "Allow display over other apps to use the floating remote."
    }
    private var fileResult: android.webkit.ValueCallback<Array<android.net.Uri>>? = null
    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val callback = fileResult
        fileResult = null
        callback?.onReceiveValue(result.data?.data?.takeIf { it.scheme == "content" && result.resultCode == RESULT_OK }?.let { arrayOf(it) })
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) acceptIntent(intent)
        setContent {
            val dark = when (model.theme) {
                "dark" -> true
                "light" -> false
                else -> isSystemInDarkTheme()
            }
            DisposableEffect(dark) {
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
                onDispose { }
            }
            MaterialTheme(colorScheme = remoteColors(dark)) {
                RemoteApp(model, dark, ::addTile, remoteApp.floatingRemoteRunning, ::toggleFloatingRemote, ::chooseSubtitle)
            }
        }
    }

    override fun onStart() { super.onStart(); remoteApp.setActivityVisible(true) }
    override fun onStop() { remoteApp.setActivityVisible(false); super.onStop() }

    private fun toggleFloatingRemote(enabled: Boolean) {
        if (!enabled) {
            stopService(Intent(this, FloatingRemoteService::class.java))
        } else if (SystemSettings.canDrawOverlays(this)) {
            startFloatingRemote()
        } else {
            try {
                overlayPermission.launch(Intent(SystemSettings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            } catch (_: android.content.ActivityNotFoundException) {
                model.notice = "This phone doesn’t offer the display-over-other-apps permission."
            }
        }
    }

    private fun startFloatingRemote() {
        try {
            ContextCompat.startForegroundService(this, Intent(this, FloatingRemoteService::class.java))
        } catch (_: IllegalStateException) {
            model.notice = "Couldn’t start the floating remote. Open Settings and try again."
        } catch (_: SecurityException) {
            model.notice = "Android didn’t allow the floating remote to start."
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        acceptIntent(intent)
    }

    private fun acceptIntent(intent: Intent) {
        when (intent.action) {
            OPEN_REMOTE -> model.openRemote()
            OPEN_PLAYBACK -> model.playbackPage = true
            Intent.ACTION_SEND -> {
                val link = sharedVideo(intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
                if (link == null) model.notice = "Share an HTTPS video link from your browser."
                else {
                    model.shareLink = link
                    model.playbackPage = true
                }
            }
        }
    }

    private fun addTile() {
        if (Build.VERSION.SDK_INT >= 33) {
            getSystemService(StatusBarManager::class.java).requestAddTileService(
                ComponentName(this, RemoteTile::class.java), "TV Remote",
                android.graphics.drawable.Icon.createWithResource(this, R.drawable.ic_remote_tile),
                mainExecutor
            ) { result ->
                if (result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED ||
                    result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED) {
                    model.notice = "TV Remote is in Quick Settings."
                }
            }
        } else model.notice = "Open Quick Settings, tap Edit, and drag TV Remote into your tiles."
    }

    private fun chooseSubtitle(callback: android.webkit.ValueCallback<Array<android.net.Uri>>) {
        fileResult?.onReceiveValue(null)
        fileResult = callback
        val request = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        try { picker.launch(request) }
        catch (_: android.content.ActivityNotFoundException) {
            fileResult = null
            callback.onReceiveValue(null)
        }
    }

    companion object {
        const val OPEN_REMOTE = "app.tvremote.android.OPEN_REMOTE"
        const val OPEN_PLAYBACK = "app.tvremote.android.OPEN_PLAYBACK"
    }
}

internal fun remoteColors(dark: Boolean) = if (dark) darkColorScheme(
    primary = Color(0xffeeeeee), onPrimary = Color(0xff141414),
    background = Color(0xff121212), onBackground = Color(0xfff4f4f4),
    surface = Color(0xff222222), onSurface = Color(0xfff4f4f4),
    surfaceVariant = Color(0xff2c2c2c), onSurfaceVariant = Color(0xffbbbbbb)
) else lightColorScheme(
    primary = Color(0xff202020), onPrimary = Color.White,
    background = Color(0xfff4f4f4), onBackground = Color(0xff181818),
    surface = Color(0xfffcfcfc), onSurface = Color(0xff181818),
    surfaceVariant = Color(0xffe7e7e7), onSurfaceVariant = Color(0xff565656)
)
