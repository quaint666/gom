package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.video.longestVideo
import io.github.quaint666.gom.shared.Words
import java.math.RoundingMode
import java.text.NumberFormat
import java.util.Locale

/** What the pages say for the codes Settings can get (`Scripts/text.ts`), on top of [say]'s. */
internal fun Words.saySettings(failure: Failure, limits: Map<String, Any> = emptyMap()): String = when (failure.code) {
    "two_step_required" -> errors.twoStepRequired
    "wrong_password" -> errors.wrongPassword
    "password_short_for_two_step_off" -> errors.passwordShortForTwoStepOff(limits.number("passwordMin"))
    "two_step_on" -> errors.twoStepOn
    "two_step_off" -> errors.twoStepOff
    "confirm_mismatch" -> errors.confirmMismatch
    "owner_cannot_delete" -> errors.ownerCannotDelete
    "invalid_about" -> errors.invalidAbout(limits.number("aboutChars"), limits.number("aboutLines"))
    "too_large" -> errors.tooLarge(size(limits.number("imageBytes"), locale), size(limits.number("fileBytes"), locale))
    "picture_too_large" -> errors.pictureTooLarge(size(limits.number("imageBytes"), locale))
    "sticker_too_large" -> errors.stickerTooLarge(size(limits.number("stickerBytes"), locale))
    "animated_avatar_too_large" -> errors.animatedAvatarTooLarge(size(limits.number("avatarAnimatedBytes"), locale))
    "animated_cover" -> errors.animatedCover
    "animated_too_large" -> errors.animatedTooLarge(size(limits.number("animatedBytes"), locale))
    "image_dimensions" -> errors.imageDimensions
    "invalid_image" -> errors.invalidImage
    "video_too_large" -> limits.number("videoBytes").let { errors.videoTooLarge(size(it, locale), longestVideo(it.toLong()) / 60) }
    "video_cannot_shrink" -> errors.videoCannotShrink
    "location_stays" -> errors.locationStays
    "too_many_uploads" -> errors.tooManyUploads
    "busy" -> errors.busy
    "daily_upload_limit" -> errors.dailyUploadLimit(size(limits.number("uploadDailyBytes"), locale))
    "empty_upload" -> errors.emptyUpload
    "pack_full" -> errors.packFull(limits.number("stickersPerPack"))
    "too_many_packs" -> errors.tooManyPacks(limits.number("stickerPacksPerPerson"))
    else -> say(failure, limits)
}

/** Bytes as the pages write them (`formatSize`): at most one decimal, with the decimal mark of [locale], a [Words.locale]. */
internal fun size(bytes: Int, locale: String): String = size(bytes.toLong(), locale)

internal fun size(bytes: Long, locale: String): String {
    val format = NumberFormat.getNumberInstance(Locale.forLanguageTag(locale)).apply {
        maximumFractionDigits = 1
        roundingMode = RoundingMode.HALF_UP
    }
    fun number(value: Double) = format.format(value)
    return when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> "${number(bytes / 1024.0)} KB"
        bytes < 1024 * 1024 * 1024 -> "${number(bytes / (1024.0 * 1024.0))} MB"
        else -> "${number(bytes / (1024.0 * 1024.0 * 1024.0))} GB"
    }
}
