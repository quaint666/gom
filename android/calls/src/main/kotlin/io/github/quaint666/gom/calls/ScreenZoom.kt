package io.github.quaint666.gom.calls

/** How much bigger than whole a shared screen is shown, and how far moved from the middle of its room, in pixels. */
data class ScreenZoom(val scale: Float = 1f, val x: Float = 0f, val y: Float = 0f) {
    /**
     * [factor] times bigger about the fingers, which are at ([atX], [atY]) from the room's middle and have moved by ([dx], [dy]). The
     * picture is [width] by [height] when whole: larger than the room, it shows no gap at either edge; else it stays in the middle.
     */
    fun moved(factor: Float, atX: Float, atY: Float, dx: Float, dy: Float, width: Float, height: Float, roomWidth: Float, roomHeight: Float): ScreenZoom {
        val to = (scale * factor).coerceIn(1f, CallProtocol.SCREEN_ZOOM_MAX.toFloat())
        fun held(move: Float, length: Float, room: Float): Float {
            val most = maxOf(0f, (length * to - room) / 2)
            return move.coerceIn(-most, most)
        }
        // What was under the fingers stays under them.
        return ScreenZoom(to, held(atX - (atX - dx - x) * to / scale, width, roomWidth), held(atY - (atY - dy - y) * to / scale, height, roomHeight))
    }
}
