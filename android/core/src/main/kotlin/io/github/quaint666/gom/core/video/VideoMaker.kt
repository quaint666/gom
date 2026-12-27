package io.github.quaint666.gom.core.video

import java.io.File
import java.io.IOException

/** What a picked video is: its size as shown, how long it plays and whether it has sound. */
data class VideoFacts(val width: Int, val height: Int, val seconds: Double, val hasSound: Boolean)

/** What the phone itself does with a video: Android's codecs, or a test's stand-in. Blocks: never on the main thread. */
interface VideoCodec {
    /** Null when it is no video this phone reads. */
    fun facts(file: File): VideoFacts?

    /** A new MP4 (H.264, AAC) of [source] as [plan] says; false when this phone cannot, or it was [stopped]. */
    fun transcode(source: File, out: File, plan: VideoPlan, progress: (Float) -> Unit, stopped: () -> Boolean): Boolean

    /** A new MP4 holding [source]'s pictures and sound, copied over as they are; false when they cannot be. */
    fun copy(source: File, out: File): Boolean

    /** The video's first picture as a JPEG; null when it cannot be had. */
    fun picture(video: File): ByteArray?
}

/** What became of making a video ready. */
sealed interface Ready {
    /** It is in the file asked for. */
    data object Made : Ready
    /** It cannot be sent; [code] as the tray says it. */
    data class Refused(val code: String) : Ready
    /** The job's time was up, or it was taken out: nothing is decided. */
    data object Stopped : Ready
}

/**
 * Makes a picked video ready to send, on this phone (MED-9, SEC-30): made again as an MP4 within 720p and [VideoCodec] planned by
 * its length, or where that cannot be done the original, if it fits. Whatever goes has its location and times taken out. [picture]
 * is written where a still could be taken.
 */
class VideoMaker(private val codec: VideoCodec) {
    /** A video's size, as shown, and length; null when the phone cannot read it. */
    fun facts(file: File): VideoFacts? = codec.facts(file)

    fun make(source: File, out: File, picture: File, most: Long, progress: (Float) -> Unit, stopped: () -> Boolean): Ready {
        fun fits(file: File) = most <= 0 || file.length() <= most
        val facts = codec.facts(source)
        val plan = facts?.let { videoPlan(it.width, it.height, it.seconds, most, it.hasSound) }
        val made = plan != null && codec.transcode(source, out, plan, progress, stopped) && fits(out) && cleanMp4(out)
        if (stopped()) return Ready.Stopped
        if (!made) {
            if (!fits(source)) return Ready.Refused(if (facts != null && plan == null) "video_too_large" else "video_cannot_shrink")
            val kept = try {
                if (saysMp4(source)) {
                    source.copyTo(out, overwrite = true)
                    true
                } else codec.copy(source, out)
            } catch (_: IOException) {
                false
            }
            if (!kept || !cleanMp4(out) || !fits(out)) return Ready.Refused("location_stays")
        }
        // Without a still the video still goes.
        codec.picture(out)?.let {
            try {
                picture.writeBytes(it)
            } catch (_: IOException) {
                picture.delete()
            }
        }
        return Ready.Made
    }
}
