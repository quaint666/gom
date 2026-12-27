package io.github.quaint666.gom.core.video

import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLExt
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

private const val AVC = "video/avc"
private const val AAC = "audio/mp4a-latm"
private const val WAIT_US = 10_000L
/** A codec that gives nothing for this many waits in a row (20 seconds) is given up on. */
private const val MOST_IDLE = 2_000
private const val FRAME_WAIT_SECONDS = 5L
private const val FRAMES_A_SECOND = 30
private const val SAMPLE_BYTES = 4 * 1024 * 1024
private const val STILL_EDGE = 640
private const val STILL_QUALITY = 80

/**
 * Android's own codecs: MediaExtractor reads, MediaCodec decodes and encodes, the picture scaled between them by OpenGL, and
 * MediaMuxer writes. No library.
 */
class AndroidVideoCodec : VideoCodec {
    override fun facts(file: File): VideoFacts? = retrieve(file) { from ->
        fun number(key: Int) = from.extractMetadata(key)?.toLongOrNull()
        val width = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toInt()
        val height = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toInt()
        val millis = number(MediaMetadataRetriever.METADATA_KEY_DURATION)
        if (width == null || height == null || millis == null || width <= 0 || height <= 0 || millis <= 0) null
        else {
            val turned = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.let { it % 180 != 0L } == true
            VideoFacts(if (turned) height else width, if (turned) width else height, millis / 1000.0,
                from.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) != null)
        }
    }

    override fun picture(video: File): ByteArray? = retrieve(video) { from ->
        from.getScaledFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, STILL_EDGE, STILL_EDGE)?.let { frame ->
            val bytes = ByteArrayOutputStream()
            frame.compress(Bitmap.CompressFormat.JPEG, STILL_QUALITY, bytes)
            bytes.toByteArray()
        }
    }

    private fun <T> retrieve(file: File, read: (MediaMetadataRetriever) -> T?): T? = try {
        val from = MediaMetadataRetriever()
        try {
            from.setDataSource(file.path)
            read(from)
        } finally {
            from.release()
        }
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null
    }

    override fun copy(source: File, out: File): Boolean = attempt(out) {
        val from = MediaExtractor()
        try {
            from.setDataSource(source.path)
            val muxer = MediaMuxer(out.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            try {
                val tracks = mutableMapOf<Int, Int>()
                for (index in 0 until from.trackCount) {
                    val format = from.getTrackFormat(index)
                    val mime = format.getString(MediaFormat.KEY_MIME).orEmpty()
                    if (!mime.startsWith("video/") && !mime.startsWith("audio/")) continue
                    if (mime.startsWith("video/")) muxer.setOrientationHint(rotationOf(format))
                    tracks[index] = muxer.addTrack(format)
                    from.selectTrack(index)
                }
                muxer.start()
                val buffer = ByteBuffer.allocate(SAMPLE_BYTES)
                val info = MediaCodec.BufferInfo()
                while (true) {
                    val size = from.readSampleData(buffer, 0)
                    if (size < 0) break
                    info.set(0, size, from.sampleTime, flagsOf(from))
                    tracks[from.sampleTrackIndex]?.let { muxer.writeSampleData(it, buffer, info) }
                    from.advance()
                }
                muxer.stop()
                true
            } finally {
                muxer.release()
            }
        } finally {
            from.release()
        }
    }

    override fun transcode(source: File, out: File, plan: VideoPlan, progress: (Float) -> Unit, stopped: () -> Boolean): Boolean =
        attempt(out) {
            val pictures = MediaExtractor()
            val sounds = MediaExtractor()
            try {
                pictures.setDataSource(source.path)
                sounds.setDataSource(source.path)
                val video = trackOf(pictures, "video/") ?: return@attempt false
                val audio = trackOf(sounds, "audio/")
                // A track left out would make a different video from the one chosen.
                if (audio != null && sounds.getTrackFormat(audio).getString(MediaFormat.KEY_MIME) != AAC) return@attempt false
                pictures.selectTrack(video)
                audio?.let(sounds::selectTrack)
                Encoding(pictures, pictures.getTrackFormat(video), sounds, audio?.let(sounds::getTrackFormat), out, plan)
                    .use { it.run(progress, stopped) }
            } finally {
                pictures.release()
                sounds.release()
            }
        }

    /** Whatever a codec throws means this phone cannot do it, and leaves no half a file. */
    private fun attempt(out: File, work: () -> Boolean): Boolean {
        val done = try {
            work()
        } catch (_: IOException) {
            false
        } catch (_: RuntimeException) {
            false
        }
        if (!done) out.delete()
        return done
    }
}

private fun trackOf(from: MediaExtractor, kind: String): Int? =
    (0 until from.trackCount).firstOrNull { from.getTrackFormat(it).getString(MediaFormat.KEY_MIME).orEmpty().startsWith(kind) }

private fun rotationOf(format: MediaFormat): Int =
    if (format.containsKey(MediaFormat.KEY_ROTATION)) format.getInteger(MediaFormat.KEY_ROTATION) else 0

private fun flagsOf(from: MediaExtractor): Int =
    if (from.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0

/** One transcode: the pictures decoded onto a texture and drawn, smaller, into the encoder; the sound copied beside them. */
private class Encoding(private val from: MediaExtractor, private val source: MediaFormat, private val sounds: MediaExtractor,
    private val sound: MediaFormat?, out: File, plan: VideoPlan) : AutoCloseable {
    private val opened = mutableListOf<() -> Unit>()
    private val rotation = rotationOf(source)
    // The pictures stay the way they were recorded, and the file says how to turn them, as the original did.
    private val width = if (rotation % 180 == 0) plan.width else plan.height
    private val height = if (rotation % 180 == 0) plan.height else plan.width
    private val length = if (source.containsKey(MediaFormat.KEY_DURATION)) source.getLong(MediaFormat.KEY_DURATION) else 0L
    private val frames = Semaphore(0)
    private val buffer = ByteBuffer.allocate(SAMPLE_BYTES)
    private val encoder: MediaCodec
    private val decoder: MediaCodec
    private val gl: Gl
    private val texture: SurfaceTexture
    private val muxer: MediaMuxer
    private var videoTrack = -1
    private var soundTrack = -1
    private var soundOver = false

    init {
        try {
            val target = MediaFormat.createVideoFormat(AVC, width, height).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, plan.bitrate)
                setInteger(MediaFormat.KEY_FRAME_RATE, FRAMES_A_SECOND)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
            }
            encoder = MediaCodec.createEncoderByType(AVC)
            opened.add(encoder::release)
            encoder.configure(target, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            val input = encoder.createInputSurface()
            opened.add(input::release)
            gl = Gl(input, width, height)
            opened.add(gl::close)
            val listener = HandlerThread("video-frames").apply { start() }
            opened.add { listener.quitSafely() }
            texture = SurfaceTexture(gl.name)
            opened.add(texture::release)
            texture.setOnFrameAvailableListener({ frames.release() }, Handler(listener.looper))
            val output = Surface(texture)
            opened.add(output::release)
            // The turn is left to the file, and a wide-range picture is brought into the ordinary range.
            source.setInteger(MediaFormat.KEY_ROTATION, 0)
            source.setInteger(MediaFormat.KEY_COLOR_TRANSFER_REQUEST, MediaFormat.COLOR_TRANSFER_SDR_VIDEO)
            decoder = MediaCodec.createDecoderByType(source.getString(MediaFormat.KEY_MIME).orEmpty())
            opened.add(decoder::release)
            decoder.configure(source, output, null, 0)
            muxer = MediaMuxer(out.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            opened.add(muxer::release)
            muxer.setOrientationHint(rotation)
            encoder.start()
            decoder.start()
        } catch (e: IOException) {
            close()
            throw e
        } catch (e: RuntimeException) {
            close()
            throw e
        }
    }

    fun run(progress: (Float) -> Unit, stopped: () -> Boolean): Boolean {
        val info = MediaCodec.BufferInfo()
        var fed = false
        var decoded = false
        var idle = 0
        var told = 0f
        while (true) {
            if (stopped() || idle > MOST_IDLE) return false
            idle++
            if (!fed) {
                val index = decoder.dequeueInputBuffer(WAIT_US)
                if (index >= 0) {
                    val size = decoder.getInputBuffer(index)?.let { from.readSampleData(it, 0) } ?: -1
                    fed = size < 0
                    decoder.queueInputBuffer(index, 0, maxOf(size, 0), if (fed) 0 else from.sampleTime,
                        if (fed) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
                    if (!fed) from.advance()
                    idle = 0
                }
            }
            if (!decoded) {
                val index = decoder.dequeueOutputBuffer(info, 0)
                if (index >= 0) {
                    idle = 0
                    val draw = info.size > 0
                    decoder.releaseOutputBuffer(index, draw)
                    if (draw) {
                        if (!frames.tryAcquire(FRAME_WAIT_SECONDS, TimeUnit.SECONDS)) return false
                        texture.updateTexImage()
                        gl.draw(texture, info.presentationTimeUs * 1000)
                    }
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
                        decoded = true
                        encoder.signalEndOfInputStream()
                    }
                }
            }
            while (true) {
                val index = encoder.dequeueOutputBuffer(info, if (decoded) WAIT_US else 0)
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    videoTrack = muxer.addTrack(encoder.outputFormat)
                    sound?.let { soundTrack = muxer.addTrack(it) }
                    muxer.start()
                } else if (index >= 0) {
                    idle = 0
                    val made = encoder.getOutputBuffer(index)
                    // The codec's settings are in the track's format already.
                    if (made != null && info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                        muxer.writeSampleData(videoTrack, made, info)
                        copySound(info.presentationTimeUs)
                        if (length > 0) {
                            val part = (info.presentationTimeUs.toFloat() / length).coerceIn(0f, 1f)
                            if (part - told >= 0.05f) {
                                told = part
                                progress(part)
                            }
                        }
                    }
                    val over = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                    encoder.releaseOutputBuffer(index, false)
                    if (over) {
                        copySound(Long.MAX_VALUE)
                        muxer.stop()
                        return true
                    }
                } else break
            }
        }
    }

    /** The sound up to [time], between the pictures, so that a player finds both in one place. */
    private fun copySound(time: Long) {
        if (soundTrack < 0) return
        val info = MediaCodec.BufferInfo()
        while (!soundOver && sounds.sampleTime <= time) {
            val size = sounds.readSampleData(buffer, 0)
            if (size < 0) {
                soundOver = true
                return
            }
            info.set(0, size, maxOf(sounds.sampleTime, 0), flagsOf(sounds))
            muxer.writeSampleData(soundTrack, buffer, info)
            soundOver = !sounds.advance()
        }
    }

    override fun close() {
        for (release in opened.asReversed()) {
            try {
                release()
            } catch (_: RuntimeException) {
                // One that failed to start has nothing to give back.
            }
        }
        opened.clear()
    }
}

private const val VERTEX = """
attribute vec4 at;
attribute vec4 from;
uniform mat4 turn;
varying vec2 point;
void main() {
    gl_Position = at;
    point = (turn * from).xy;
}
"""
private const val FRAGMENT = """
#extension GL_OES_EGL_image_external : require
precision mediump float;
varying vec2 point;
uniform samplerExternalOES picture;
void main() {
    gl_FragColor = texture2D(picture, point);
}
"""

private fun floats(vararg values: Float) = ByteBuffer.allocateDirect(values.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    .apply { put(values).position(0) }

/** The least of OpenGL that draws one decoded picture over the whole of the encoder's surface. */
private class Gl(surface: Surface, private val width: Int, private val height: Int) : AutoCloseable {
    private val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    private val context: android.opengl.EGLContext
    private val window: android.opengl.EGLSurface
    private val corners = floats(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)
    private val points = floats(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f)
    private val turn = FloatArray(16)
    private val program: Int
    val name: Int

    init {
        val version = IntArray(2)
        check(EGL14.eglInitialize(display, version, 0, version, 1))
        val wanted = intArrayOf(EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
            EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGLExt.EGL_RECORDABLE_ANDROID, 1, EGL14.EGL_NONE)
        val configs = arrayOfNulls<EGLConfig>(1)
        val count = IntArray(1)
        check(EGL14.eglChooseConfig(display, wanted, 0, configs, 0, 1, count, 0) && count[0] > 0)
        context = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT,
            intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
        window = EGL14.eglCreateWindowSurface(display, configs[0], surface, intArrayOf(EGL14.EGL_NONE), 0)
        check(EGL14.eglMakeCurrent(display, window, window, context))
        program = GLES20.glCreateProgram()
        for ((kind, code) in listOf(GLES20.GL_VERTEX_SHADER to VERTEX, GLES20.GL_FRAGMENT_SHADER to FRAGMENT)) {
            val shader = GLES20.glCreateShader(kind)
            GLES20.glShaderSource(shader, code)
            GLES20.glCompileShader(shader)
            GLES20.glAttachShader(program, shader)
        }
        GLES20.glLinkProgram(program)
        val linked = IntArray(1)
        GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, linked, 0)
        check(linked[0] == GLES20.GL_TRUE)
        val names = IntArray(1)
        GLES20.glGenTextures(1, names, 0)
        name = names[0]
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, name)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    }

    fun draw(texture: SurfaceTexture, nanos: Long) {
        texture.getTransformMatrix(turn)
        GLES20.glViewport(0, 0, width, height)
        GLES20.glUseProgram(program)
        val at = GLES20.glGetAttribLocation(program, "at")
        val from = GLES20.glGetAttribLocation(program, "from")
        GLES20.glVertexAttribPointer(at, 2, GLES20.GL_FLOAT, false, 0, corners)
        GLES20.glEnableVertexAttribArray(at)
        GLES20.glVertexAttribPointer(from, 2, GLES20.GL_FLOAT, false, 0, points)
        GLES20.glEnableVertexAttribArray(from)
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "turn"), 1, false, turn, 0)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        EGLExt.eglPresentationTimeANDROID(display, window, nanos)
        check(EGL14.eglSwapBuffers(display, window))
    }

    override fun close() {
        EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        EGL14.eglDestroySurface(display, window)
        EGL14.eglDestroyContext(display, context)
        EGL14.eglReleaseThread()
    }
}
