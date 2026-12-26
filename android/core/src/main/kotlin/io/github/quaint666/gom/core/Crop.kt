package io.github.quaint666.gom.core

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

// Which part of a photo becomes a profile or group picture (a square) or a cover (a wide strip), as the pages work it out
// (`Scripts/crop.tsx`). The server cuts the original, so the picture is compressed only once (MED-13).

/** The part to keep: its left and top as parts of the upright picture's width and height, its size as a part of the largest that fits. */
data class Crop(val x: Double, val y: Double, val size: Double) {
    /** As the address of an upload says it. */
    fun query(): String = "?x=$x&y=$y&size=$size"
}

/** How the photo lies under the window: how much bigger than "the shorter side fills it", and how far its middle is from the window's. */
data class CropView(val zoom: Float = 1f, val dx: Float = 0f, val dy: Float = 0f)

/** The photo's pixels (upright), the width of the window on screen, and the window's width over its height. */
data class CropShape(val width: Float, val height: Float, val window: Float, val ratio: Float = 1f) {
    /** Screen pixels to a pixel of the photo: at no zoom, the window holds the largest part of its shape. */
    fun scale(zoom: Float): Float = window / min(width, height * ratio) * zoom

    /** The view held so the window never shows past the photo's edge. */
    fun hold(view: CropView): CropView {
        val zoom = view.zoom.coerceIn(1f, MOST_ZOOM)
        val k = scale(zoom)
        val mx = max(0f, (width * k - window) / 2)
        val my = max(0f, (height * k - window / ratio) / 2)
        return CropView(zoom, view.dx.coerceIn(-mx, mx), view.dy.coerceIn(-my, my))
    }

    /** Bigger or smaller about the window's middle. */
    fun zoomTo(view: CropView, zoom: Float): CropView {
        val to = zoom.coerceIn(1f, MOST_ZOOM)
        return hold(CropView(to, view.dx * to / view.zoom, view.dy * to / view.zoom))
    }

    /** What the window shows. Rounded, and kept from falling a hair below zero, which the server would refuse. */
    fun cropOf(view: CropView): Crop {
        val k = scale(view.zoom).toDouble()
        val wide = window / k
        val tall = wide / ratio
        fun part(n: Double) = ((n * MILLION).roundToLong() / MILLION).coerceIn(0.0, 1.0)
        return Crop(part(((width - wide) / 2 - view.dx / k) / width), part(((height - tall) / 2 - view.dy / k) / height),
            part(1.0 / view.zoom))
    }

    companion object {
        const val MOST_ZOOM = 4f
        private const val MILLION = 1_000_000.0
    }
}

/** From a file's first bytes: any GIF, or a WebP that says it has frames. Such a picture is kept as sent. */
fun isMoving(head: ByteArray): Boolean {
    val text = String(head, Charsets.ISO_8859_1)
    return text.startsWith("GIF8") ||
        (text.startsWith("RIFF") && head.size > 20 && text.substring(8, 16) == "WEBPVP8X" && head[20].toInt() and 0x02 != 0)
}
