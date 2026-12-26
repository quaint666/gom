package io.github.quaint666.gom.calls

import android.content.Context
import android.content.Intent
import android.hardware.display.DisplayManager
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.Surface
import android.view.WindowManager
import org.webrtc.PeerConnectionFactory
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoTrack

/**
 * This phone's screen as a video track (section 2f), by WebRTC's `ScreenCapturerAndroid`, which takes Android's leave, makes the
 * virtual display and hears when Android takes it back ([onEnded]). The capture follows the screen's shape as the phone turns; from
 * Android 14, which tells it, the size of what is captured (the screen, or one app's window). Everything here runs on the main
 * thread: the capturer's own calls wait for its thread, so a resize made on that thread could block a stop for ever.
 */
internal class ScreenCapture(private val context: Context, factory: PeerConnectionFactory, grant: ScreenGrant, private val onEnded: () -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val displays = context.getSystemService(DisplayManager::class.java)
    private var stopped = false
    /** Android tells the captured size itself (14 and later): the screen's own is then not looked at. */
    private var contentTold = false
    private var size = screenSize()

    private val capturer = ScreenCapturerAndroid(grant.data as Intent, object : MediaProjection.Callback() {
        override fun onStop() { main.post { if (!stopped) onEnded() } }
        override fun onCapturedContentResize(width: Int, height: Int) {
            main.post { contentTold = true; follow(captureSize(width, height)) }
        }
    })

    private val turned = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) = Unit
        override fun onDisplayRemoved(displayId: Int) = Unit
        override fun onDisplayChanged(displayId: Int) { if (displayId == Display.DEFAULT_DISPLAY && !contentTold) follow(screenSize()) }
    }

    private val helper = SurfaceTextureHelper.create("screen", VideoFeeds.egl.eglBaseContext)
    private val source = factory.createVideoSource(true)
    val track: VideoTrack = factory.createVideoTrack("screen", source)

    init {
        try {
            capturer.initialize(helper, context, source.capturerObserver)
            capturer.startCapture(size.first, size.second, 0)   // the capturer takes no frame rate: a frame comes as the screen changes
            displays.registerDisplayListener(turned, main)
        } catch (e: RuntimeException) {
            stop()
            throw e
        }
    }

    /** Android's leave as taken up, for the phone's sound to be captured with it too. */
    val projection: MediaProjection? get() = capturer.mediaProjection

    /**
     * The screen's two sides from its bounds, and which of them is across from the display itself: the bounds, read outside a
     * window, may still be those from before a turn when the display says it has turned.
     */
    private fun screenSize(): Pair<Int, Int> {
        val bounds = context.getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds
        val long = maxOf(bounds.width(), bounds.height())
        val short = minOf(bounds.width(), bounds.height())
        val display = displays.getDisplay(Display.DEFAULT_DISPLAY)
        val turned = display.rotation == Surface.ROTATION_90 || display.rotation == Surface.ROTATION_270
        val upright = (display.mode.physicalHeight >= display.mode.physicalWidth) != turned
        return if (upright) captureSize(short, long) else captureSize(long, short)
    }

    private fun follow(next: Pair<Int, Int>) {
        if (stopped || next == size) return
        size = next
        capturer.changeCaptureFormat(next.first, next.second, 0)
    }

    fun stop() {
        if (stopped) return
        stopped = true
        displays.unregisterDisplayListener(turned)
        capturer.stopCapture()
        capturer.dispose()
        track.dispose()
        source.dispose()
        helper.dispose()
    }
}
