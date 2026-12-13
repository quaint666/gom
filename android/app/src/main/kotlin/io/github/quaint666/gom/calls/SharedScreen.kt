package io.github.quaint666.gom.calls

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.update
import org.webrtc.RendererCommon
import org.webrtc.VideoTrack

/**
 * A call while they share their screen (section 2e): [header] on top, the screen whole in the room between, the two cameras small
 * below it (beside it on a phone on its side), and [controls] at the bottom. [cameras] is told the long and short side of a tile.
 */
@Composable
internal fun SharedScreen(track: VideoTrack, header: @Composable () -> Unit, cameras: @Composable (Dp, Dp) -> Unit, controls: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding()) {
        val sideways = maxWidth > maxHeight
        Column(Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            header()
            if (sideways) Row(Modifier.weight(1f).fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                ScreenPicture(track, Modifier.weight(1f).fillMaxHeight())
                Column(Modifier.padding(start = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { cameras(88.dp, 62.dp) }
            } else {
                ScreenPicture(track, Modifier.weight(1f).fillMaxWidth().padding(vertical = 8.dp))
                Row(Modifier.padding(bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) { cameras(148.dp, 104.dp) }
            }
            controls()
        }
    }
}

/**
 * Their screen, whole, pinched and dragged to look closer. The renderer is laid out at the picture's own size and scaled to the
 * room, so its surface holds every pixel that came and small writing stays sharp zoomed in.
 */
@Composable
internal fun ScreenPicture(track: VideoTrack, modifier: Modifier) {
    key(track) {
        var frame by remember { mutableStateOf<IntSize?>(null) }
        var zoom by remember { mutableStateOf(ScreenZoom()) }
        BoxWithConstraints(modifier.clipToBounds().background(Color.Black), contentAlignment = Alignment.Center) {
            val roomWidth = constraints.maxWidth.toFloat()
            val roomHeight = constraints.maxHeight.toFloat()
            val size = frame
            // How much the picture's own size is scaled to be whole in the room.
            val fit = if (size == null) 1f else minOf(roomWidth / size.width, roomHeight / size.height)
            val width = if (size == null) roomWidth else size.width * fit
            val height = if (size == null) roomHeight else size.height * fit
            val density = LocalDensity.current
            val own = if (size == null) Modifier.fillMaxSize() else with(density) { Modifier.requiredSize(size.width.toDp(), size.height.toDp()) }
            Renderer(track, own, onTop = false, onFrame = { w, h ->
                frame = IntSize(w, h)
                VideoFeeds.pictures.update { it.copy(screenWide = w > h) }
            }) {
                // Held again here: the room or the picture's shape may have changed since the last touch.
                val held = zoom.moved(1f, 0f, 0f, 0f, 0f, width, height, roomWidth, roomHeight)
                it.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
                it.scaleX = fit * held.scale
                it.scaleY = fit * held.scale
                it.translationX = held.x
                it.translationY = held.y
            }
            // The touches are taken by a layer of the room's size, over the renderer.
            Box(Modifier.fillMaxSize().pointerInput(width, height, roomWidth, roomHeight) {
                detectTransformGestures { at, drag, factor, _ ->
                    zoom = zoom.moved(factor, at.x - roomWidth / 2, at.y - roomHeight / 2, drag.x, drag.y, width, height, roomWidth, roomHeight)
                }
            })
        }
    }
}
