package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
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

/** Two fingers zoom and move; one finger moves a zoomed picture, and on one that is not zoomed is left to what is around it. */
internal fun Modifier.zooms(zoom: Zoom, key: Any): Modifier = pointerInput(key) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false)
        do {
            val event = awaitPointerEvent()
            if (event.changes.size > 1 || zoom.zoomed) {
                zoom.gesture(event.calculateZoom(), event.calculatePan(), size.width, size.height)
                event.changes.forEach { it.consume() }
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
