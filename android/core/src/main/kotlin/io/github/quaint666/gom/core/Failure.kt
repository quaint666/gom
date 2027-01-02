package io.github.quaint666.gom.core

import io.github.quaint666.gom.shared.Words

/** Why a request did not do what was asked: the server's code, or "network", "server", "unauthorized" or "unknown". */
data class Failure(val code: String, val retryAfter: Int? = null) {
    companion object {
        fun of(answer: Answer): Failure = Failure(
            when {
                answer.status == 0 -> "network"
                else -> answer.error ?: when {
                    answer.status == 401 -> "unauthorized"
                    answer.status >= 500 -> "server"
                    else -> "unknown"
                }
            },
            answer.retryAfter,
        )
    }
}

/**
 * What the pages say for [failure] (`Scripts/text.ts`), for the codes the app's screens can get (UX-17). [limits] are the server's
 * (`GET /api/client`), for the sentences that name one; the server does not refuse with such a code before they are known.
 */
fun Words.say(failure: Failure, limits: Map<String, Any> = emptyMap()): String = when (failure.code) {
    "network" -> errors.network
    "room_full" -> errors.roomFull
    "room_not_empty" -> errors.roomNotEmpty
    "not_in_room" -> errors.notInRoom
    "server" -> errors.server
    "recovery_key" -> keys.notPassword
    "invalid_credentials" -> errors.invalidCredentials
    "code_required" -> errors.codeRequired
    "invalid_code" -> errors.invalidCode
    "sign_in_closed" -> errors.signInClosed
    "too_many_attempts" -> failure.retryAfter.let { wait ->
        when {
            wait == null -> errors.tooManyAttempts
            wait < 60 -> errors.tooManyAttemptsWait(wait)
            else -> errors.tooManyAttemptsMinutes((wait + 59) / 60)
        }
    }
    "terms_required" -> errors.termsRequired
    "id_taken" -> errors.idTaken
    "invalid_gom_id" -> errors.invalidGomId(limits.number("gomIdMin"), limits.number("gomIdMax"))
    "password_too_short" -> errors.passwordTooShort(limits.number("passwordMin"))
    "password_too_short_two_step" -> errors.passwordTooShort(limits.number("passwordMinTwoStep"))
    "password_too_long" -> errors.passwordTooLong(limits.number("passwordMax"))
    "password_too_common" -> errors.passwordTooCommon
    "password_has_name" -> errors.passwordHasName
    "invalid_display_name" -> errors.invalidDisplayName(limits.number("nameChars"))
    "invalid_note" -> errors.invalidNote(limits.number("noteChars"))
    "missing_fields" -> errors.missingFields
    "sign_up_full" -> errors.signUpFull
    "invalid_link" -> errors.invalidLink
    "user_not_found" -> errors.userNotFound
    "cannot_add_self" -> errors.cannotAddSelf
    "already_friends" -> errors.alreadyFriends
    "you_blocked_them" -> errors.youBlockedThem
    "invalid_report" -> errors.invalidReport
    "report_limit" -> errors.reportLimit
    "chat_encrypted" -> errors.chatEncrypted
    "chat_blocked" -> errors.chatBlocked
    "keys_stale" -> errors.keysStale
    "not_friends" -> errors.notFriends
    "owner_only" -> errors.ownerOnly
    "empty_message" -> errors.emptyMessage
    "message_too_long" -> errors.messageTooLong(limits.number("messageChars").toString())
    "invalid_message" -> errors.invalidMessage
    "too_many_messages" -> errors.tooManyMessages
    "too_many_friend_requests" -> errors.tooManyFriendRequests
    "invalid_reply" -> errors.invalidReply
    "invalid_sticker" -> errors.invalidSticker
    "pin_limit" -> errors.pinLimit(limits.number("pins"))
    "invalid_palette" -> errors.invalidPalette
    "invalid_crop" -> errors.invalidCrop
    "animated_cover" -> errors.animatedCover
    "invalid_name" -> errors.threadName(limits.number("nameChars"))
    "invalid_root" -> errors.threadRoot
    "not_on_a_thread" -> errors.notOnAThread
    "thread_closed" -> errors.threadClosed
    "too_many_threads" -> errors.tooManyThreads
    "not_editable" -> errors.notEditable
    "not_your_message" -> errors.notYourMessage
    "revision_taken" -> errors.revisionTaken
    "invalid_reaction" -> errors.invalidReaction
    "invalid_attachment" -> errors.invalidAttachment
    "too_many_attachments" -> errors.tooManyAttachments(limits.number("attachments"))
    else -> errors.other
}

/** A number among the server's limits; 0 when it is not one. */
fun Map<String, Any>.number(name: String): Int = (get(name) as? Long)?.toInt() ?: 0
