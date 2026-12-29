package app.tvremote.android

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore

class RemoteApplication : Application() {
    private val remoteStore = ViewModelStore()
    internal val remote by lazy {
        ViewModelProvider(remoteStore, ViewModelProvider.AndroidViewModelFactory.getInstance(this))[TvRemoteModel::class.java]
    }

    internal var activityVisible by mutableStateOf(false)
        private set
    internal var floatingRemoteRunning by mutableStateOf(false)
    private var floatingPanelVisible = false

    internal fun setActivityVisible(visible: Boolean) = updateVisibility(visible, floatingPanelVisible)

    internal fun setFloatingPanelVisible(visible: Boolean) = updateVisibility(activityVisible, visible)

    private fun updateVisibility(activity: Boolean, panel: Boolean) {
        val wasVisible = activityVisible || floatingPanelVisible
        activityVisible = activity
        floatingPanelVisible = panel
        val visible = activity || panel
        if (visible == wasVisible) return
        if (visible) remote.foreground() else remote.background()
    }
}
