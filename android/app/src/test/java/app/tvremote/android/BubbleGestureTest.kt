package app.tvremote.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BubbleGestureTest {
    @Test fun tapAndSmallMovementLeaveClickHandlingToAndroid() {
        val gesture = BubbleGesture(12)
        gesture.begin(300f, 220f)
        assertFalse(gesture.startDrag(303f, 226f))
        assertEquals(BubbleGesture.End.NATIVE_BUTTON, gesture.finish(released = true))
    }

    @Test fun movingBeyondSlopClaimsTheGestureOnlyOnce() {
        val gesture = BubbleGesture(12)
        gesture.begin(300f, 220f)
        assertTrue(gesture.startDrag(300f, 233f))
        assertFalse(gesture.startDrag(305f, 270f))
        assertEquals(BubbleGesture.End.DROP_OR_DOCK, gesture.finish(released = true))
    }

    @Test fun interruptedDragCanDockButCannotRemoveTheBubble() {
        val gesture = BubbleGesture(12)
        gesture.begin(300f, 220f)
        gesture.startDrag(320f, 220f)
        assertEquals(BubbleGesture.End.DOCK, gesture.finish(released = false))
        gesture.cancel()
        assertEquals(BubbleGesture.End.DOCK, gesture.finish(released = true))
    }

    @Test fun secondFingerCancelsTheTapAndTheNextTapStillWorks() {
        val gesture = BubbleGesture(12)
        gesture.begin(300f, 220f)
        gesture.cancel()
        assertFalse(gesture.startDrag(400f, 220f))
        assertEquals(BubbleGesture.End.CONSUME, gesture.finish(released = true))
        gesture.begin(300f, 220f)
        assertEquals(BubbleGesture.End.NATIVE_BUTTON, gesture.finish(released = true))
    }
}
