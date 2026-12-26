package io.github.quaint666.gom.core.video

import android.graphics.Color
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.UUID
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val WAIT_US = 10_000L
private const val FRAMES = 30

/** The phone's own codecs on a video the test films itself: one second of a changing colour, 1920 by 1080, without sound. */
class VideoCodecTest {
    private val folder = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "video-${UUID.randomUUID()}")
        .apply { mkdirs() }
    private val codec = AndroidVideoCodec()
    private val source = File(folder, "source.mp4")
    private val out = File(folder, "out.mp4")

    @After
    fun clear() {
        folder.deleteRecursively()
    }

    private fun film() {
        val format = MediaFormat.createVideoFormat("video/avc", 1920, 1080).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, 4_000_000)
            setInteger(MediaFormat.KEY_FRAME_RATE, FRAMES)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        val encoder = MediaCodec.createEncoderByType("video/avc")
        encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        val surface = encoder.createInputSurface()
        encoder.start()
        val muxer = MediaMuxer(source.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        val info = MediaCodec.BufferInfo()
        var track = -1
        var written = 0
        fun drain(toEnd: Boolean) {
            var tries = 0
            while (tries < 500) {
                val index = encoder.dequeueOutputBuffer(info, WAIT_US)
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    track = muxer.addTrack(encoder.outputFormat)
                    muxer.start()
                } else if (index >= 0) {
                    if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                        // The surface's own times are the clock's: the test's are even.
                        info.presentationTimeUs = written++ * 1_000_000L / FRAMES
                        encoder.getOutputBuffer(index)?.let { muxer.writeSampleData(track, it, info) }
                    }
                    val over = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                    encoder.releaseOutputBuffer(index, false)
                    if (over) return
                } else if (!toEnd) return
                else tries++
            }
        }
        for (frame in 0 until FRAMES) {
            val canvas = surface.lockHardwareCanvas()
            canvas.drawColor(Color.rgb(frame * 8, 80, 160))
            surface.unlockCanvasAndPost(canvas)
            drain(false)
        }
        encoder.signalEndOfInputStream()
        drain(true)
        muxer.stop()
        muxer.release()
        encoder.stop()
        encoder.release()
        surface.release()
    }

    // Requirement: MED-9
    @Test
    fun a_1080p_video_comes_out_as_a_720p_mp4_that_can_be_cleaned() {
        film()
        val facts = codec.facts(source)
        assertEquals(1920, facts?.width)

        assertTrue(codec.transcode(source, out, VideoPlan(1280, 720, 1_000_000), {}, { false }))
        assertTrue(cleanMp4(out))

        assertEquals(1280 to 720, codec.facts(out)?.let { it.width to it.height })
        assertNotNull(codec.picture(out))
    }

    // Requirement: SEC-30
    @Test
    fun copying_makes_a_new_mp4_of_the_same_pictures() {
        film()

        assertTrue(codec.copy(source, out))

        assertEquals(1920 to 1080, codec.facts(out)?.let { it.width to it.height })
    }
}
