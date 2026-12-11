package io.github.quaint666.gom.calls

import kotlinx.coroutines.flow.MutableStateFlow
import org.webrtc.EglBase
import org.webrtc.VideoTrack

/**
 * The call's two pictures, from the connection (`WebRtcMedia`) to the call screen. A track is here only while there is something to
 * draw it from; the screen draws theirs only while their camera is on.
 */
object VideoFeeds {
    data class Pictures(val mine: VideoTrack? = null, val theirs: VideoTrack? = null, val front: Boolean = true)

    val pictures = MutableStateFlow(Pictures())

    /** The one drawing context the cameras, the codecs and the views share; kept for the life of the app. */
    val egl: EglBase by lazy { EglBase.create() }
}
