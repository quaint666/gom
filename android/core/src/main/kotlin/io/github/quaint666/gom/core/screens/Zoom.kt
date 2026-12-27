package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput

private const val MOST_ZOOM = 4f
private const val ZOOM_STEP = 1.5f
private const val TAPPED_ZOOM = 2.5f

/** The one zoom of a picture looked at (MED-19): up to four times, never past its edges. */
@Stable
internal class Zoom {
    var scale by mutableFloatStateOf(1f)
        private set
    var shift by mutableStateOf(Offset.Zero)
        private set

    val zoomed: Boolean get() = scale > 1f
    val full: Boolean get() = scale >= MOST_ZOOM

    private fun to(next: Float) {
        scale = next.coerceIn(1f, MOST_ZOOM)
        if (scale == 1f) shift = Offset.Zero
    }

    fun closer() = to(scale * ZOOM_STEP)

    fun further() = to(scale / ZOOM_STEP)

    fun reset() = to(1f)

    /** Closer on the place pressed, [from] the middle: it stays under the finger. */
    fun on(from: Offset) {
        to(TAPPED_ZOOM)
        shift = from * (1 - scale)
    }

    fun gesture(factor: Float, pan: Offset, width: Int, height: Int) {
        to(scale * factor)
        val x = width * (scale - 1) / 2
        val y = height * (scale - 1) / 2
        val next = shift + pan
        shift = Offset(next.x.coerceIn(-x, x), next.y.coerceIn(-y, y))
    }
}

@Composable
internal fun rememberZoom(): Zoom = remember { Zoom() }

/**
 * Two fingers zoom and move; one finger moves a zoomed picture, and on one that is not zoomed is left to what is around it. A
 * double press zooms in where it was, and a press on a zoomed picture puts it back (MED-44).
 */
internal fun Modifier.zooms(zoom: Zoom, key: Any): Modifier = pointerInput(key) {
    detectTapGestures(
        onDoubleTap = { at -> if (zoom.zoomed) zoom.reset() else zoom.on(at - Offset(size.width / 2f, size.height / 2f)) },
        onTap = { if (zoom.zoomed) zoom.reset() },
    )
}.pointerInput(key) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false)
        var moved = Offset.Zero
        do {
            val event = awaitPointerEvent()
            if (event.changes.size > 1 || zoom.zoomed) {
                val pan = event.calculatePan()
                moved += pan
                zoom.gesture(event.calculateZoom(), pan, size.width, size.height)
                // A finger that has not moved is left to be read as a press.
                if (event.changes.size > 1 || moved.getDistance() > viewConfiguration.touchSlop) event.changes.forEach { it.consume() }
            }
        } while (event.changes.any { it.pressed })
    }
}

/** Draws what is under it as [zoom] has it. */
internal fun Modifier.zoomedBy(zoom: Zoom): Modifier = graphicsLayer {
    scaleX = zoom.scale
    scaleY = zoom.scale
    translationX = zoom.shift.x
    translationY = zoom.shift.y
}
