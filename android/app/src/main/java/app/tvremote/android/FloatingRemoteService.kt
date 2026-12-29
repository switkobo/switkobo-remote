package app.tvremote.android

import android.animation.ValueAnimator
import android.app.AppOpsManager
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.graphics.Point
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.Display
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.AccelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.ComposeView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

class FloatingRemoteService : Service() {
    private val remoteApp get() = application as RemoteApplication
    private val model get() = remoteApp.remote
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var windowContext: Context
    private lateinit var windows: WindowManager
    private var overlay: View? = null
    private var dropTarget: DropTarget? = null
    private var dismissingBubble = false
    private var panelOwner: FloatingPanelOwner? = null
    private var wakeRecovery: Job? = null
    private var expanded = false
    private var closingPanel = false
    private var started = false
    private var dockRight = true
    private var verticalPosition = .62f
    private val displayUpdates = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            wakeRecovery?.cancel()
            if (intent.action == Intent.ACTION_SCREEN_OFF) {
                hideRemote()
                return
            }
            // Screen-on and user-present can arrive before the device reports it is unlocked.
            wakeRecovery = scope.launch {
                repeat(10) { attempt ->
                    refresh()
                    if (overlay != null || remoteApp.activityVisible) return@launch
                    if (attempt < 9) delay(if (attempt < 4) 150L else 700L)
                }
            }
        }
    }
    private val permissionUpdates = AppOpsManager.OnOpChangedListener { _, _ ->
        handler.post { if (started && !Settings.canDrawOverlays(this)) stopSelf() }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP || !Settings.canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (started) return START_STICKY
        startForeground(NOTIFICATION, notification())
        val display = getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
        if (display == null) { stopSelf(); return START_NOT_STICKY }
        val displayContext = createDisplayContext(display)
        windowContext = if (Build.VERSION.SDK_INT >= 30)
            displayContext.createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
        else displayContext
        windows = windowContext.getSystemService(WindowManager::class.java)
        ContextCompat.registerReceiver(this, displayUpdates, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }, ContextCompat.RECEIVER_NOT_EXPORTED)
        getSystemService(AppOpsManager::class.java).startWatchingMode(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, packageName, permissionUpdates)
        dockRight = model.store.prefs.getBoolean("floating-right", true)
        verticalPosition = model.store.prefs.getFloat("floating-position", .62f).coerceIn(0f, 1f)
        started = true
        remoteApp.floatingRemoteRunning = true
        scope.launch { snapshotFlow { remoteApp.activityVisible }.collect { refresh() } }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (started) {
            if (closingPanel) expanded = false
            removeWindow()
            refresh()
        }
    }

    private fun refresh() {
        if (!started || dismissingBubble) return
        if (!Settings.canDrawOverlays(this)) { stopSelf(); return }
        val screenOn = getSystemService(PowerManager::class.java).isInteractive
        val locked = getSystemService(KeyguardManager::class.java).isKeyguardLocked
        if (remoteApp.activityVisible || !screenOn || locked) {
            hideRemote()
        } else if (overlay == null) {
            showWindow()
        }
    }

    private fun hideRemote() {
        expanded = false
        removeWindow()
        remoteApp.setFloatingPanelVisible(false)
    }

    private fun togglePanel() {
        if (closingPanel) return
        val panel = overlay
        if (expanded && panel != null && ValueAnimator.areAnimatorsEnabled()) {
            val now = SystemClock.uptimeMillis()
            val cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
            try {
                panel.dispatchTouchEvent(cancel)
            } finally {
                cancel.recycle()
            }
            closingPanel = true
            panel.animate().cancel()
            panel.animate().alpha(0f).scaleX(PANEL_START_SCALE).scaleY(PANEL_START_SCALE)
                .setDuration(120).setInterpolator(AccelerateInterpolator())
                .withEndAction { if (overlay === panel) replacePanel(false) }.start()
            return
        }
        replacePanel(!expanded)
    }

    private fun replacePanel(showControls: Boolean) {
        expanded = showControls
        removeWindow()
        refresh()
    }

    private fun showWindow() {
        val bounds = usableSize()
        val gap = dp(8)
        val bubbleSize = dp(56)
        val bubbleY = gap + ((bounds.y - bubbleSize - 2 * gap).coerceAtLeast(0) * verticalPosition).roundToInt()
        val width = if (expanded) (bounds.x - 2 * gap).coerceIn(1, dp(310)) else bubbleSize
        val panelHeight = (bounds.y - 2 * gap).coerceIn(1, dp(396))
        val baseFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        val flags = if (expanded) baseFlags or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH else baseFlags
        val params = WindowManager.LayoutParams(width, if (expanded) panelHeight else bubbleSize,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, flags, PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.LEFT
            x = if (dockRight) (bounds.x - width - gap).coerceAtLeast(0) else gap
            y = if (expanded) bubbleY.coerceAtMost((bounds.y - panelHeight - gap).coerceAtLeast(0)) else bubbleY
            title = "TV Remote"
            if (Build.VERSION.SDK_INT >= 30) {
                fitInsetsTypes = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
                isFitInsetsIgnoringVisibility = true
            }
        }
        val view = if (expanded) createPanel() else createBubble(params, bounds)
        val animateOpening = expanded && ValueAnimator.areAnimatorsEnabled()
        if (expanded) {
            view.pivotX = if (dockRight) width - bubbleSize / 2f else bubbleSize / 2f
            view.pivotY = (bubbleY + bubbleSize / 2f - params.y).coerceIn(0f, panelHeight.toFloat())
        }
        if (animateOpening) {
            view.alpha = 0f
            view.scaleX = PANEL_START_SCALE
            view.scaleY = PANEL_START_SCALE
        }
        try {
            windows.addView(view, params)
            overlay = view
            remoteApp.setFloatingPanelVisible(expanded)
            if (animateOpening) {
                view.animate().alpha(1f).scaleX(1f).scaleY(1f)
                    .setDuration(180).setInterpolator(DecelerateInterpolator()).start()
            }
        } catch (_: WindowManager.BadTokenException) {
            panelOwner?.destroy()
            panelOwner = null
            model.notice = "Android couldn’t display the floating remote."
            stopSelf()
        } catch (_: SecurityException) {
            panelOwner?.destroy()
            panelOwner = null
            stopSelf()
        }
    }

    private fun createPanel(): FrameLayout {
        val owner = FloatingPanelOwner()
        panelOwner = owner
        return object : FrameLayout(windowContext) {
            override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                if (closingPanel) return true
                if (event.actionMasked != MotionEvent.ACTION_OUTSIDE) return super.dispatchTouchEvent(event)
                // Leave the real tap with the underlying app and collapse after input dispatch.
                handler.post { if (this@FloatingRemoteService.overlay === this && expanded) togglePanel() }
                return true
            }
        }.apply {
            setViewTreeLifecycleOwner(owner)
            setViewTreeSavedStateRegistryOwner(owner)
            addView(ComposeView(windowContext).apply {
                filterTouchesWhenObscured = true
                setContent {
                    FloatingRemotePanel(model, dockRight, ::togglePanel, ::openFullRemote) { stopSelf() }
                }
            }, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
    }

    private fun createBubble(params: WindowManager.LayoutParams, bounds: Point) = ImageButton(windowContext).apply {
        setImageResource(R.drawable.tv_remote_icon)
        scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
        background = null
        setPadding(0, 0, 0, 0)
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) = outline.setOval(0, 0, view.width, view.height)
        }
        clipToOutline = true
        contentDescription = "Expand TV remote"
        filterTouchesWhenObscured = true
        setOnClickListener { button ->
            // Swap windows after Android has finished delivering the native click.
            handler.post { if (this@FloatingRemoteService.overlay === button && !dismissingBubble && !expanded) togglePanel() }
        }
        val gesture = BubbleGesture(ViewConfiguration.get(context).scaledTouchSlop)
        val gap = dp(8)
        val maxX = (bounds.x - params.width - gap).coerceAtLeast(gap)
        val maxY = (bounds.y - params.height - gap).coerceAtLeast(gap)
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var overTarget = false
        fun moveBubble(event: MotionEvent) {
            params.x = (startX + (event.rawX - downX).roundToInt()).coerceIn(gap, maxX)
            params.y = (startY + (event.rawY - downY).roundToInt()).coerceIn(gap, maxY)
            windows.updateViewLayout(this, params)
        }
        fun isOverTarget() = dropTarget?.bounds?.contains(params.x + params.width / 2, params.y + params.height / 2) == true
        fun cancelNativeClick(event: MotionEvent) {
            val cancel = MotionEvent.obtain(event)
            try {
                cancel.action = MotionEvent.ACTION_CANCEL
                onTouchEvent(cancel)
            } finally {
                cancel.recycle()
            }
        }
        setOnTouchListener { view, event ->
            if (dismissingBubble) return@setOnTouchListener true
            if (this@FloatingRemoteService.overlay !== view) return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX
                    downY = event.rawY
                    startX = params.x
                    startY = params.y
                    gesture.begin(downX, downY)
                    overTarget = false
                    false // ImageButton handles down/up and generates the ordinary click.
                }
                MotionEvent.ACTION_POINTER_DOWN -> {
                    cancelNativeClick(event)
                    gesture.cancel()
                    hideDropTarget()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (gesture.cancelled) return@setOnTouchListener true
                    if (gesture.startDrag(event.rawX, event.rawY)) {
                        cancelNativeClick(event)
                        showDropTarget(bounds)
                    }
                    if (!gesture.dragging) return@setOnTouchListener false
                    moveBubble(event)
                    val inside = isOverTarget()
                    if (inside != overTarget) {
                        overTarget = inside
                        dropTarget?.let { highlightDropTarget(it.view, inside) }
                        if (inside && model.haptics) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    val end = gesture.finish(event.actionMasked == MotionEvent.ACTION_UP)
                    if (end == BubbleGesture.End.NATIVE_BUTTON) return@setOnTouchListener false
                    if (end == BubbleGesture.End.DROP_OR_DOCK) {
                        moveBubble(event)
                        if (isOverTarget()) {
                            dismissBubble(view)
                            return@setOnTouchListener true
                        }
                    }
                    hideDropTarget()
                    if (gesture.dragging) {
                        dockRight = params.x + params.width / 2 >= bounds.x / 2
                        params.x = if (dockRight) maxX else gap
                        verticalPosition = (params.y - gap).toFloat() / (maxY - gap).coerceAtLeast(1)
                        windows.updateViewLayout(view, params)
                        model.store.prefs.edit().putBoolean("floating-right", dockRight)
                            .putFloat("floating-position", verticalPosition).apply()
                    }
                    true
                }
                else -> gesture.dragging || gesture.cancelled
            }
        }
    }

    private data class DropTarget(val view: View, val bounds: Rect)

    private fun showDropTarget(screen: Point) {
        val gap = dp(8)
        val width = (screen.x - 2 * gap).coerceIn(1, dp(126))
        val height = (screen.y - 2 * gap).coerceIn(1, dp(58))
        val params = WindowManager.LayoutParams(width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.LEFT
            x = ((screen.x - width) / 2).coerceAtLeast(0)
            y = (screen.y - height - dp(24)).coerceAtLeast(gap)
            title = "Remove floating remote"
            alpha = .8f // A non-touchable overlay at this opacity can pass touches through on Android 12+.
            if (Build.VERSION.SDK_INT >= 30) {
                fitInsetsTypes = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
                isFitInsetsIgnoringVisibility = true
            }
        }
        val target = LinearLayout(windowContext).apply {
            gravity = Gravity.CENTER
            orientation = LinearLayout.HORIZONTAL
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            background = dropTargetBackground(false)
            addView(ImageView(context).apply { setImageResource(R.drawable.ic_bubble_remove) }, LinearLayout.LayoutParams(dp(21), dp(21)))
            addView(TextView(context).apply {
                text = "Remove"
                textSize = 14f
                setTextColor(0xfff8f8f8.toInt())
                setPadding(dp(7), 0, 0, 0)
                setSingleLine()
            })
        }
        try {
            windows.addView(target, params)
        } catch (_: WindowManager.BadTokenException) {
            return
        } catch (_: SecurityException) {
            return
        }
        val hitArea = Rect(params.x, params.y, params.x + width, params.y + height).apply { inset(-gap, -gap) }
        dropTarget = DropTarget(target, hitArea)
    }

    private fun dropTargetBackground(active: Boolean) = GradientDrawable().apply {
        cornerRadius = dp(29).toFloat()
        setColor(if (active) 0xffa22c49.toInt() else 0xff202020.toInt())
        setStroke(dp(1), if (active) 0xfffa8297.toInt() else 0xff7a7a7a.toInt())
    }

    private fun highlightDropTarget(view: View, active: Boolean) {
        view.background = dropTargetBackground(active)
        if (ValueAnimator.areAnimatorsEnabled()) {
            val scale = if (active) 1.07f else 1f
            view.animate().scaleX(scale).scaleY(scale).setDuration(110).setInterpolator(DecelerateInterpolator()).start()
        }
    }

    private fun dismissBubble(view: View) {
        dismissingBubble = true
        if (!ValueAnimator.areAnimatorsEnabled()) {
            stopSelf()
            return
        }
        view.animate().alpha(0f).scaleX(.5f).scaleY(.5f).setDuration(140).start()
        // Stop even if a screen lock or configuration change cancels the animation.
        handler.postDelayed({ stopSelf() }, 140)
    }

    private fun hideDropTarget() {
        val view = dropTarget?.view ?: return
        dropTarget = null
        view.animate().cancel()
        try { windows.removeViewImmediate(view) }
        catch (_: IllegalArgumentException) { /* Android already removed the window. */ }
    }

    private fun removeWindow() {
        hideDropTarget()
        closingPanel = false
        val view = overlay ?: return
        overlay = null
        view.animate().cancel()
        try {
            windows.removeViewImmediate(view)
        } catch (_: IllegalArgumentException) {
            // Android may already have removed the window on permission revocation.
        } finally {
            panelOwner?.destroy()
            panelOwner = null
        }
    }

    @Suppress("DEPRECATION")
    private fun usableSize(): Point {
        if (Build.VERSION.SDK_INT >= 30) {
            val metrics = windows.currentWindowMetrics
            val insets = metrics.windowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            return Point(metrics.bounds.width() - insets.left - insets.right,
                metrics.bounds.height() - insets.top - insets.bottom)
        }
        return Point().also { windows.defaultDisplay.getSize(it) }
    }

    private fun dp(value: Int) = (value * windowContext.resources.displayMetrics.density).roundToInt()

    private fun openFullRemote() {
        try { startActivity(remoteIntent()) }
        catch (_: SecurityException) { model.notice = "Open TV Remote from your home screen." }
    }

    private fun remoteIntent() = Intent(this, MainActivity::class.java).apply {
        action = MainActivity.OPEN_REMOTE
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }

    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Floating remote", NotificationManager.IMPORTANCE_LOW)
        )
        val open = PendingIntent.getActivity(this, NOTIFICATION, remoteIntent(), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, NOTIFICATION, Intent(this, FloatingRemoteService::class.java).setAction(STOP),
            PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_remote_tile)
            .setContentTitle("Floating remote is on").setContentText("Use TV controls over other apps")
            .setContentIntent(open).setOngoing(true).setVisibility(Notification.VISIBILITY_SECRET)
            .addAction(Notification.Action.Builder(null, "Turn off", stop).build()).build()
    }

    override fun onDestroy() {
        scope.cancel()
        handler.removeCallbacksAndMessages(null)
        if (started) {
            started = false
            unregisterReceiver(displayUpdates)
            getSystemService(AppOpsManager::class.java).stopWatchingMode(permissionUpdates)
        }
        removeWindow()
        remoteApp.setFloatingPanelVisible(false)
        remoteApp.floatingRemoteRunning = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private companion object {
        const val PANEL_START_SCALE = .94f
        const val CHANNEL = "floating-remote"
        const val NOTIFICATION = 71
        const val STOP = "stop-floating-remote"
    }
}

private class FloatingPanelOwner : SavedStateRegistryOwner {
    private val lifecycleRegistry = LifecycleRegistry(this)
    private val controller = SavedStateRegistryController.create(this)
    override val lifecycle: Lifecycle get() = lifecycleRegistry
    override val savedStateRegistry get() = controller.savedStateRegistry

    init {
        controller.performAttach()
        controller.performRestore(null)
        lifecycleRegistry.currentState = Lifecycle.State.RESUMED
    }

    fun destroy() { lifecycleRegistry.currentState = Lifecycle.State.DESTROYED }
}
