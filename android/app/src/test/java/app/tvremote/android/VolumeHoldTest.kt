package app.tvremote.android

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class VolumeHoldTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    @After fun close() { scope.cancel() }

    @Test fun aSlowTvNeverAccumulatesRepeatRequestsAndLiftCancelsTheWait() {
        val acknowledgement = CompletableDeferred<Boolean>()
        var commands = 0
        val waits = mutableListOf<Long>()
        val hold = scope.launch { repeatVolume(send = { commands++; acknowledgement.await() }, wait = { waits += it }) }
        assertEquals(1, commands); assertTrue(waits.isEmpty())
        hold.cancel(); acknowledgement.complete(true)
        assertEquals(1, commands); assertTrue(waits.isEmpty()); assertTrue(hold.isCancelled)
    }
    @Test fun repeatsWaitForBothTheAcknowledgementAndTheHoldDelay() {
        val pause = CompletableDeferred<Unit>()
        val secondAcknowledgement = CompletableDeferred<Boolean>()
        var commands = 0
        val waits = mutableListOf<Long>()
        val hold = scope.launch {
            repeatVolume(send = { commands++; if (commands == 1) true else secondAcknowledgement.await() },
                wait = { waits += it; pause.await() })
        }
        assertEquals(1, commands); assertEquals(listOf(420L), waits)
        pause.complete(Unit); assertEquals(2, commands); assertEquals(listOf(420L), waits)
        hold.cancel(); secondAcknowledgement.complete(true)
        assertEquals(2, commands); assertEquals(listOf(420L), waits)
    }
    @Test fun aRejectedVolumeCommandStopsTheGestureWithoutRetrying() {
        var commands = 0
        val waits = mutableListOf<Long>()
        val hold = scope.launch { repeatVolume(send = { commands++; false }, wait = { waits += it }) }
        assertTrue(hold.isCompleted); assertEquals(1, commands); assertTrue(waits.isEmpty())
    }
    @Test fun releasingDuringTheInitialHoldDelayPreventsEveryRepeat() {
        val pause = CompletableDeferred<Unit>()
        var commands = 0
        val hold = scope.launch { repeatVolume(send = { commands++; true }, wait = { pause.await() }) }
        assertEquals(1, commands)
        hold.cancel(); pause.complete(Unit)
        assertEquals(1, commands); assertTrue(hold.isCancelled)
    }
}
