package io.github.quaint666.gom.core.send

import io.github.quaint666.gom.core.e2e.Ceiling
import io.github.quaint666.gom.core.e2e.FileKind
import io.github.quaint666.gom.core.e2e.cleanName
import io.github.quaint666.gom.core.e2e.says
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.video.VideoFacts
import io.github.quaint666.gom.core.video.cleanMp4
import io.github.quaint666.gom.core.video.saysMp4
import java.io.File
import java.io.IOException
import kotlin.math.roundToLong

/**
 * A video or a file made ready for an encrypted chat on this phone, as the web's `media.ts`: a video loses everything that says
 * where and when it was taken before it is sealed, and is not sent when that cannot be done (E2E-10, SEC-26). Pictures are
 * SealedPicture.kt's.
 */
sealed interface ReadyFile {
    /** The file is what gets sealed; [small] is a video's still picture, and the rest what the message says of them. */
    class Made(val kind: FileKind, val name: String, val width: Int? = null, val height: Int? = null, val ms: Int? = null,
        val small: ByteArray? = null) : ReadyFile

    /** Why it is not sent, as a code of the server's. */
    class Refused(val code: String) : ReadyFile
}

private val OTHER_BRANDS = listOf("heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1", "avif", "avis")
private val OTHER_VIDEO = Regex("""\.(webm|mkv|avi|wmv|flv|mpe?g|m2ts|mts|3gp|ogv|mov|mp4|m4v)$""", RegexOption.IGNORE_CASE)

/** A photo in a format nothing here can take its data out of: HEIC, HEIF, AVIF, TIFF and camera raw. */
private fun otherPicture(head: ByteArray) = (head.says(4, "ftyp") && OTHER_BRANDS.any { head.says(8, it) }) ||
    head.says(0, "II*\u0000") || head.says(0, "MM\u0000*")

/** A video that is not an MP4, by its name or its first bytes: WebM and Matroska, AVI, FLV. */
private fun otherVideo(head: ByteArray, name: String) = OTHER_VIDEO.containsMatchIn(name) ||
    (head.size >= 4 && head[0] == 0x1a.toByte() && head[1] == 0x45.toByte() && head[2] == 0xdf.toByte() && head[3] == 0xa3.toByte()) ||
    (head.says(0, "RIFF") && head.says(8, "AVI ")) || head.says(0, "FLV")

/** The first bytes of [file], enough to know its kind by. Fewer for a shorter one. */
internal fun headOf(file: File): ByteArray = file.inputStream().use { input ->
    val head = ByteArray(16)
    var had = 0
    while (had < head.size) {
        val read = input.read(head, had, head.size - had)
        if (read < 0) break
        had += read
    }
    head.copyOf(had)
}

/**
 * [file] is the phone's own copy, which is cleaned where it lies. [poster] is a video's still picture, where there is one.
 * [limits] are the server's; [still] draws the small version of one.
 */
fun prepareMedia(file: File, name: String, poster: File, limits: Map<String, Any>, facts: (File) -> VideoFacts?,
    draw: Draw = phoneDraw): ReadyFile {
    val videoBytes = limits.number("videoBytes")
    val fileBytes = limits.number("fileBytes")
    // Not read yet: it waits for them.
    if (videoBytes <= 0 || fileBytes <= 0) return ReadyFile.Refused("network")
    if (file.length() == 0L) return ReadyFile.Refused("empty_upload")
    // Too large for any kind: not read at all.
    if (file.length() > minOf(maxOf(videoBytes, fileBytes).toLong(), Ceiling.BYTES.toLong())) return ReadyFile.Refused("too_large")
    return try {
        val head = headOf(file)
        val mp4 = saysMp4(file)
        when {
            otherPicture(head) -> ReadyFile.Refused("invalid_image")
            (if (mp4) !cleanMp4(file) else otherVideo(head, name)) -> ReadyFile.Refused("location_stays")
            else -> {
                val video = if (mp4) facts(file) else null
                val named = cleanName(name)
                if (video == null) {
                    if (file.length() > fileBytes) ReadyFile.Refused("too_large") else ReadyFile.Made(FileKind.File, named)
                } else if (file.length() > videoBytes) ReadyFile.Refused("video_too_large")
                else ReadyFile.Made(FileKind.Video, named, video.width, video.height,
                    (video.seconds * 1000).roundToLong().toInt().takeIf { it > 0 }, still(poster, limits, draw))
            }
        }
    } catch (_: IOException) {
        ReadyFile.Refused("invalid_attachment")
    }
}

/** A video's still picture at the small size; without one the video still goes. */
private fun still(poster: File, limits: Map<String, Any>, draw: Draw): ByteArray? {
    if (!poster.isFile) return null
    val drawn = draw.draw(poster.readBytes(), limits.number("thumbEdge"), limits.number("thumbQuality")) ?: return null
    return drawn.bytes.takeIf { it.size <= limits.number("posterBytes") }
}
