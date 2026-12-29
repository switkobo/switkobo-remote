package app.tvremote.android

import kotlin.math.hypot

internal class BubbleGesture(private val touchSlop: Int) {
    private var downX = 0f
    private var downY = 0f
    var dragging = false
        private set
    var cancelled = false
        private set

    fun begin(x: Float, y: Float) {
        downX = x
        downY = y
        dragging = false
        cancelled = false
    }

    fun startDrag(x: Float, y: Float): Boolean {
        if (cancelled || dragging || hypot(x - downX, y - downY) <= touchSlop) return false
        dragging = true
        return true
    }

    fun cancel() { cancelled = true }

    fun finish(released: Boolean): End = when {
        dragging && !cancelled && released -> End.DROP_OR_DOCK
        dragging -> End.DOCK
        cancelled -> End.CONSUME
        else -> End.NATIVE_BUTTON
    }

    enum class End { NATIVE_BUTTON, DROP_OR_DOCK, DOCK, CONSUME }
}
