package io.github.quaint666.gom.core.video

import kotlin.math.roundToInt
import kotlin.math.roundToLong

// How a picked video is sent so that it fits the server's limit: its size and bitrate, chosen from its length before it is encoded
// (MED-9). The pages' `Scripts/videoPlan.ts`, number for number.

/** 720p: the shorter side at most 720 pixels. */
private const val HD = 720
/** 480p, for a video too long to fit at 720p. */
private const val SD = 480
/** The bitrate a short video gets, per pixel of a picture (2 Mbit/s at 1280x720). */
private const val PEAK_BITS_PER_PIXEL = 2_000_000.0 / (1280 * 720)
/** Below this a 720p picture turns to mush, so the video goes at 480p instead. */
private const val HD_FLOOR = 800_000.0
/** Below this even 480p does: the video is too long to send. */
private const val SD_FLOOR = 400_000.0
/** What the sound may take: phones record AAC at up to 256 kbit/s, and it is copied as it is. */
private const val SOUND = 256_000.0
/** The share of the limit aimed at: an encoder's bitrate is an average, and the file has its outline too. */
private const val FILL = 0.9

data class VideoSize(val width: Int, val height: Int)

data class VideoPlan(val width: Int, val height: Int, val bitrate: Int)

/** The video's own size, made smaller to fit (by default) 720p either way round, with even sides (the encoder needs them). */
fun fitted(width: Int, height: Int, shortEdge: Int = HD): VideoSize {
    val longEdge = (shortEdge * 16 / 9.0).roundToInt()
    val scale = minOf(1.0, longEdge.toDouble() / maxOf(width, height), shortEdge.toDouble() / minOf(width, height))
    fun even(n: Int) = maxOf(2, (n * scale / 2).roundToInt() * 2)
    return VideoSize(even(width), even(height))
}

/**
 * How to send a video of this size and length within [maxBytes] (0 sets no limit): 720p at up to 2 Mbit/s, less for a longer one,
 * then 480p, and null when it would not fit even at 480p's lowest bitrate.
 */
fun videoPlan(width: Int, height: Int, seconds: Double, maxBytes: Long, hasSound: Boolean): VideoPlan? {
    val budget = if (maxBytes <= 0) Double.MAX_VALUE
        else Math.floor(maxBytes * 8 * FILL / maxOf(seconds, 1.0)) - if (hasSound) SOUND else 0.0
    fun at(shortEdge: Int): VideoPlan {
        val size = fitted(width, height, shortEdge)
        val peak = (PEAK_BITS_PER_PIXEL * size.width * size.height).roundToLong()
        return VideoPlan(size.width, size.height, minOf(budget.toLong(), peak).toInt())
    }
    return when {
        budget >= HD_FLOOR -> at(HD)
        budget >= SD_FLOOR -> at(SD)
        else -> null
    }
}

/** The longest video, in seconds, that fits [maxBytes] with its sound: the length the app tells people. */
fun longestVideo(maxBytes: Long): Int = (maxBytes * 8 * FILL / (SD_FLOOR + SOUND)).toInt()

private val VIDEO_NAME = Regex("""\.(mp4|m4v|mov|webm|mkv|3gp)$""", RegexOption.IGNORE_CASE)

/** Whether a picked file is a video, by its type or, when the phone gives none, its name. */
fun isVideo(type: String, name: String): Boolean = type.startsWith("video/") || VIDEO_NAME.containsMatchIn(name)

/** The name of the MP4 made of a video of this [name]. */
fun mp4Name(name: String): String = name.replace(Regex("""\.[^./]*$"""), "").ifEmpty { "video" } + ".mp4"
