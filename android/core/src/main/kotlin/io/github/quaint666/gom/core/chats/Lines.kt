package io.github.quaint666.gom.core.chats

import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.PairColours
import io.github.quaint666.gom.shared.Tone
import io.github.quaint666.gom.shared.Words
import java.text.BreakIterator
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

// What a row of the chat list says, as the pages say it (`Scripts/chat/model.ts`, `pages/chat.tsx`).

private val VIETNAMESE: Locale = Locale.forLanguageTag("vi")

/** The first letter of [word] as a person sees it: a letter and its marks, or a whole emoji. */
private fun first(word: String): String {
    val characters = BreakIterator.getCharacterInstance(VIETNAMESE).apply { setText(word) }
    return word.substring(0, characters.next()).uppercase(VIETNAMESE)
}

/** One or two letters for a picture that is not there: the first of the first and of the last word. */
fun initials(name: String): String {
    val all = name.trim().split(Regex("""\s+""")).filter(String::isNotEmpty)
    // A bracket or a dash is not an initial: "Claude (test)" is CT. A name of marks alone keeps them.
    val words = all.map { it.replace(Regex("""^\p{P}+"""), "") }.filter(String::isNotEmpty).ifEmpty { all }
    return when (words.size) {
        0 -> "?"
        1 -> first(words[0])
        else -> first(words.first()) + first(words.last())
    }
}

/** How many colours initials are drawn in. */
const val AVATAR_TONES = 6

/** The same name always gets the same colour, the pages' and the app's alike: 1 to [AVATAR_TONES]. */
fun avatarTone(name: String): Int {
    var sum = 0L
    name.trim().lowercase(VIETNAMESE).codePoints().forEach { sum = (sum * 31 + it) % 100_003 }
    return (sum % AVATAR_TONES).toInt() + 1
}

/** The colours a name's initials are drawn in: the fill, then the letters. */
fun initialsTones(name: String, pair: PairColours): Pair<Tone, Tone> = when (avatarTone(name)) {
    1 -> pair.tint to pair.tintText
    2 -> Colours.av2Bg to Colours.av2Ink
    3 -> Colours.av3Bg to Colours.av3Ink
    4 -> Colours.av4Bg to Colours.av4Ink
    5 -> Colours.av5Bg to Colours.av5Ink
    else -> Colours.av6Bg to Colours.av6Ink
}

/** A row's time: the clock today, then "Yesterday", then the date, with its year when it is another. */
fun listTime(at: Long, now: Long, zone: ZoneId, words: Words): String {
    val then = Instant.ofEpochMilli(at).atZone(zone)
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val day = then.toLocalDate()
    return when {
        day == today -> String.format(Locale.ROOT, "%02d:%02d", then.hour, then.minute)
        day == today.minusDays(1) -> words.notices.yesterday
        day.year == today.year -> "${day.dayOfMonth}/${day.monthValue}"
        else -> "${day.dayOfMonth}/${day.monthValue}/${day.year}"
    }
}

internal fun callLength(seconds: Long): String {
    val hours = seconds / 3600
    val minutes = seconds / 60 % 60
    val rest = seconds % 60
    return if (hours > 0) String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, rest)
    else String.format(Locale.ROOT, "%d:%02d", minutes, rest)
}

/** A call this person missed: it rang out, or found them busy (only the person called misses a call). */
fun missedBy(me: String, call: CallLine): Boolean = call.callerId != me && (call.outcome == "missed" || call.outcome == "busy")

/** A call's line in a conversation, without the length, which stands beside the time (CAL-7). */
internal fun callTitle(call: CallLine, me: String, words: Words): String =
    if (call.outcome != "completed") callPreview(call, me, words) else if (call.video) words.calls.videoCall else words.calls.voiceCall

internal fun callPreview(call: CallLine, me: String, words: Words): String {
    val calls = words.calls
    val mine = call.callerId == me
    val kind = if (call.video) calls.videoCall else calls.voiceCall
    val missed = if (call.video) calls.missedVideo else calls.missed
    return when (call.outcome) {
        "completed" -> "$kind · ${callLength(call.seconds)}"
        "missed" -> if (mine) calls.noAnswer else missed
        "declined" -> if (mine) calls.declinedByThem else calls.youDeclined
        "busy" -> if (mine) calls.busy else missed
        "failed" -> calls.failed
        // An outcome this app does not know is still a call (PLT-41).
        else -> kind
    }
}

/** The line under a chat's name. [me] is the person's id. */
fun preview(chat: Conversation, me: String, words: Words): String {
    val said = words.chat
    if (chat.wordsHidden && !chat.announcements) return said.wordsHidden
    val last = chat.lastMessage ?: return said.noMessagesYet
    val mine = last.senderId == me
    if (last.deleted) {
        return when {
            last.removed -> said.removedLine
            mine -> said.recalledByYou
            chat.group -> said.recalledBy(last.senderName.orEmpty())
            else -> said.recalled
        }
    }
    last.call?.let { return callPreview(it, me, words) }
    if (last.withheld) return ""
    val who = when {
        chat.announcements -> ""
        mine -> "${words.common.you}: "
        chat.group -> "${last.senderName.orEmpty()}: "
        else -> ""
    }
    return who + when {
        last.body.isNotEmpty() -> last.body
        // Encrypted chats are not opened by this app yet.
        last.sealed -> said.cannotOpen
        last.sticker -> said.sentSticker
        last.attachment == "image" -> said.sentPicture
        last.attachment == "video" -> said.sentVideo
        last.attachment == "file" -> said.sentFile
        else -> ""
    }
}
