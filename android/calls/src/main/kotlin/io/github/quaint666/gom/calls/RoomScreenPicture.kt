package io.github.quaint666.gom.calls

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import org.webrtc.VideoTrack

/** A screen someone in a room shares ([RoomView.screen]): whole, pinched and dragged to look closer, as a call shows one. */
@Composable
fun RoomScreenPicture(screen: Any, modifier: Modifier) {
    (screen as? VideoTrack)?.let { ScreenPicture(it, modifier) }
}
