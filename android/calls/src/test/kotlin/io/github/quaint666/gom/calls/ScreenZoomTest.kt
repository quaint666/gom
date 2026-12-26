package io.github.quaint666.gom.calls

import org.junit.Assert.assertEquals
import org.junit.Test

/** A wide screen, 1000 by 500 when whole, in a tall room of 1000 by 1500. */
class ScreenZoomTest {
    private fun ScreenZoom.pinch(by: Float, atX: Float = 0f, atY: Float = 0f, dx: Float = 0f, dy: Float = 0f) =
        moved(by, atX, atY, dx, dy, 1000f, 500f, 1000f, 1500f)

    private fun expect(scale: Float, x: Float, y: Float, got: ScreenZoom) {
        assertEquals(scale, got.scale, 0.001f)
        assertEquals(x, got.x, 0.001f)
        assertEquals(y, got.y, 0.001f)
    }

    // Requirement: CAL-24
    @Test
    fun it_goes_from_whole_to_four_times() {
        expect(1f, 0f, 0f, ScreenZoom().pinch(0.5f))
        expect(4f, 0f, 0f, ScreenZoom().pinch(9f))
    }

    // Requirement: CAL-24
    @Test
    fun what_is_under_the_fingers_stays_there() {
        expect(2f, -200f, 0f, ScreenZoom().pinch(2f, atX = 200f))
    }

    // Requirement: CAL-24
    @Test
    fun it_is_dragged_only_as_far_as_its_edges_and_not_while_it_fits() {
        expect(1f, 0f, 0f, ScreenZoom().pinch(1f, dx = 300f, dy = 300f))
        // Twice as big: 500 spare to each side, and still shorter than the room.
        expect(2f, 500f, 0f, ScreenZoom(2f).pinch(1f, dx = 900f, dy = 300f))
        expect(4f, -1500f, 250f, ScreenZoom(4f).pinch(1f, dx = -9000f, dy = 9000f))
    }

    // Requirement: CAL-24
    @Test
    fun zoomed_back_out_it_returns_to_the_middle() {
        expect(1f, 0f, 0f, ScreenZoom(3f, 700f, 0f).pinch(0.1f))
    }
}
