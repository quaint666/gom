package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.video.longestVideo
import io.github.quaint666.gom.shared.Words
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
    "too_large" -> errors.tooLarge(size(limits.number("imageBytes")), size(limits.number("fileBytes")))
    "picture_too_large" -> errors.pictureTooLarge(size(limits.number("imageBytes")))
    "sticker_too_large" -> errors.stickerTooLarge(size(limits.number("stickerBytes")))
    "animated_avatar_too_large" -> errors.animatedAvatarTooLarge(size(limits.number("avatarAnimatedBytes")))
    "animated_cover" -> errors.animatedCover
    "animated_too_large" -> errors.animatedTooLarge(size(limits.number("animatedBytes")))
    "image_dimensions" -> errors.imageDimensions
    "invalid_image" -> errors.invalidImage
    "video_too_large" -> limits.number("videoBytes").let { errors.videoTooLarge(size(it), longestVideo(it.toLong()) / 60) }
    "video_cannot_shrink" -> errors.videoCannotShrink
    "location_stays" -> errors.locationStays
    "too_many_uploads" -> errors.tooManyUploads
    "busy" -> errors.busy
    "daily_upload_limit" -> errors.dailyUploadLimit(size(limits.number("uploadDailyBytes")))
    "empty_upload" -> errors.emptyUpload
    "pack_full" -> errors.packFull(limits.number("stickersPerPack"))
    "too_many_packs" -> errors.tooManyPacks(limits.number("stickerPacksPerPerson"))
    else -> say(failure, limits)
}

/** Bytes as the pages write them: a whole number, or one decimal. */
internal fun size(bytes: Int): String = size(bytes.toLong())

internal fun size(bytes: Long): String {
    fun number(value: Double) = if (value == Math.floor(value)) value.toLong().toString() else String.format(Locale.ROOT, "%.1f", value)
    return when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> "${number(bytes / 1024.0)} KB"
        bytes < 1024 * 1024 * 1024 -> "${number(bytes / (1024.0 * 1024.0))} MB"
        else -> "${number(bytes / (1024.0 * 1024.0 * 1024.0))} GB"
    }
}
