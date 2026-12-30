package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.Safety
import io.github.quaint666.gom.core.groups.Member

/** The groups in a row of the safety number. */
private const val IN_A_ROW = 4

/** The twelve groups in rows of four, as the web lays them out. */
internal fun laidOut(number: String): String = number.split(" ").chunked(IN_A_ROW).joinToString("\n") { it.joinToString(" ") }

/**
 * A one-to-one chat's safety number, for its information (`chat/safety.tsx`, E2E-57, 58). [now] stays null where there is none
 * to show: a group, encryption off, or a phone without this person's keys. [load] and [mark] block.
 */
internal class SafetyPart(private val gom: Gom, private val chat: Conversation) {
    var now by mutableStateOf<Safety?>(null)
        private set

    fun load() {
        if (chat.kind != "direct" || chat.peerId == null || gom.client.kept()?.limits?.get("encryption") != true) return
        val me = gom.account.keptMe()?.id ?: return
        val e2e = gom.e2e?.takeIf { it.holds(me) } ?: return
        // No answer keeps what was shown.
        e2e.safety(me, chat.id)?.let { now = it }
    }

    /** Marks the person verified for the number that was compared; null takes the mark away. */
    fun mark(number: String?) {
        val me = gom.account.keptMe()?.id ?: return
        gom.e2e?.verify(me, chat.id, number)
        load()
    }
}

/** The number and what may be done with it; [mark] is told the number compared, or null to take the mark away. */
@Composable
internal fun SafetyView(name: String, safety: Safety, mark: (String?) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val number = safety.number
    if (number == null) {
        Hint(words.safety.none(name))
        return
    }
    Hint(words.safety.note(name))
    // While a changed key waits, the new number is the one to compare (E2E-59); it is taken above the message field.
    BasicText(laidOut(safety.waiting ?: number), Modifier.fillMaxWidth(),
        style = style(look.pair.text, 18, FontWeight.SemiBold, TextAlign.Center).copy(fontFamily = FontFamily.Monospace))
    when {
        safety.waiting != null -> Unit
        safety.verified -> {
            BasicText(words.safety.verified, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = style(look.pair.text, 16, FontWeight.Bold))
            Button(words.safety.unverify, secondary = true) { mark(null) }
        }
        else -> Button(words.safety.verify) { mark(number) }
    }
}

/**
 * The people a group's keys are for, beside this person, each with their safety number (E2E-105); [load], [mark] and [take]
 * block. Empty where there is none to show: a group without keys here, encryption off, or a phone without this person's keys.
 */
internal class MemberSafety(private val gom: Gom, private val chat: Conversation) {
    var people by mutableStateOf(emptyList<Pair<String, Safety>>())
        private set

    fun load() {
        if (!chat.group || gom.client.kept()?.limits?.get("encryption") != true) return
        val me = gom.account.keptMe()?.id ?: return
        val e2e = gom.e2e?.takeIf { it.holds(me) } ?: return
        people = e2e.members(me, chat.id)
    }

    fun mark(person: String, number: String?) {
        val me = gom.account.keptMe()?.id ?: return
        gom.e2e?.mark(me, person, number)
        load()
    }

    /** Takes a verified person's changed key, the one whose number was shown (E2E-59). */
    fun take(person: String, number: String) {
        gom.e2e?.take(person, number)
        load()
    }
}

/** Each person's name over their number; a friend's new key is accepted in the chat with them. */
@Composable
internal fun MemberSafetyView(people: List<Pair<String, Safety>>, members: List<Member>, mark: (String, String?) -> Unit,
    take: (String, String) -> Unit) {
    val words = LocalWords.current
    for ((person, safety) in people) {
        val member = members.firstOrNull { it.id == person }
        val name = member?.name ?: words.groupKeys.someone
        SectionTitle(name)
        val waiting = safety.waiting
        if (waiting == null) SafetyView(name, safety) { number -> mark(person, number) }
        else KeyChanged(name, waiting, { take(person, waiting) }.takeIf { member?.friend != true })
    }
}
