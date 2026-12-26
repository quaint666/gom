package io.github.quaint666.gom.calls

import kotlinx.coroutines.flow.MutableStateFlow
import org.webrtc.EglBase
import org.webrtc.VideoTrack

/**
 * The call's pictures, from the connection (`WebRtcMedia`) to the call screen: the two cameras and their shared screen. The call
 * screen draws theirs only while their camera is on, and their screen only while they share it.
 */
object VideoFeeds {
    /** [several]: there is another camera to switch to. The wide flags are each picture's shape, once the screen has drawn it. */
    data class Pictures(val mine: VideoTrack? = null, val theirs: VideoTrack? = null, val front: Boolean = true, val several: Boolean = false,
        val mineWide: Boolean = false, val theirsWide: Boolean = false, val screen: VideoTrack? = null, val screenWide: Boolean = true)

    val pictures = MutableStateFlow(Pictures())

    /** The one drawing context the cameras, the codecs and the views share; kept for the life of the app. */
    val egl: EglBase by lazy { EglBase.create() }
}
