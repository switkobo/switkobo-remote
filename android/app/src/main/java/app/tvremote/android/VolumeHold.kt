package app.tvremote.android

import kotlinx.coroutines.delay

// Never enqueue repeat steps. Cancellation on lift also cancels an outstanding
// acknowledgement wait; a command already received by the TV cannot be undone.
internal suspend fun repeatVolume(send: suspend () -> Boolean, wait: suspend (Long) -> Unit = { delay(it) }) {
    if (!send()) return
    wait(420)
    while (send()) wait(240)
}
