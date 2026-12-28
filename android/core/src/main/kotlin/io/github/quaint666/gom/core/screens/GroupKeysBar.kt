package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.e2e.Again
import io.github.quaint666.gom.core.e2e.KeyLine
import io.github.quaint666.gom.core.e2e.ChatNews
import io.github.quaint666.gom.core.e2e.GroupKeys
import io.github.quaint666.gom.core.e2e.Safety
import io.github.quaint666.gom.core.e2e.Standing
import io.github.quaint666.gom.core.groups.GroupsApi
import io.github.quaint666.gom.core.groups.Member
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.shared.Words

/** The encrypted group on screen: where this phone stands with its keys, and who waits to be let in. */
internal class GroupChat(private val gom: Gom, private val me: String, private val chat: String) {
    var holds by mutableStateOf(false)
        private set
    /** The phone has been asked whether it holds this person's keys. */
    var looked by mutableStateOf(false)
        private set
    var view by mutableStateOf<GroupKeys?>(null)
        private set
    var members by mutableStateOf(emptyMap<String, Member>())
        private set
    /** What its thread says of the keys. */
    var lines by mutableStateOf(emptyList<KeyLine>())
        private set
    /** Those whose changed key waits, with the numbers to compare. */
    var blocked by mutableStateOf(emptyList<Pair<String, Safety>>())
        private set

    /** Nothing can be sealed for now: what was typed stays. */
    val stopped: Boolean get() = view.let { it != null && it.standing != Standing.READY }

    fun name(person: String, words: Words): String = members[person]?.name ?: words.groupKeys.someone

    /** Catches up, listing [letIn] (E2E-83), and gives what there is to tell. Blocks: never on the main thread. */
    fun refresh(letIn: List<String>): ChatNews {
        val none = ChatNews(emptyList(), emptyList())
        val e2e = gom.e2e ?: return none
        holds = e2e.holds(me)
        looked = true
        if (!holds) return none
        GroupsApi(gom.http).members(chat)?.let { all -> members = all.associateBy { it.id } }
        e2e.group(me, chat, letIn)?.let { view = it }
        lines = e2e.lines(me, chat)
        blocked = view?.blocked.orEmpty().mapNotNull { person -> e2e.about(person)?.let { person to it } }
        return e2e.news(chat)
    }
}

/**
 * Above the message field of an encrypted group (the web's `groupviews.tsx`): why nothing can be sent, whose changed key waits,
 * and who waits to be let in, which one tap does (E2E-83).
 */
@Composable
internal fun GroupKeysBar(group: GroupChat, limits: Map<String, Any>, letIn: (String) -> Unit, approve: (String, String) -> Unit,
    restart: () -> Unit) {
    val view = group.view ?: return
    val words = LocalWords.current
    val look = LocalLook.current
    val why = when (view.standing) {
        Standing.UNLISTED -> words.groupKeys.youAreWaiting
        Standing.DEVICES -> words.groupKeys.tooManyDevices(limits.number("devicesPerPerson"))
        // The way on is named only where this phone is offered it.
        Standing.STUCK -> if (view.again == null) words.groupKeys.keysStuck
            else "${words.groupKeys.keysStuck} ${words.groupKeys.restartToGoOn}"
        Standing.READY, Standing.BLOCKED -> null
    }
    if (why == null && group.blocked.isEmpty() && view.waiting.isEmpty()) return
    // Many may wait at once: the messages keep most of the screen.
    Column(Modifier.fillMaxWidth().heightIn(max = 240.dp).verticalScroll(rememberScrollState())
        .background(look.colour(look.pair.surface)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        why?.let { BasicText(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = style(look.pair.text, 14)) }
        view.again?.let { StartAgain(it == Again.TRUSTING, restart) }
        for ((person, safety) in group.blocked) {
            safety.waiting?.let { number ->
                // A friend's new key is accepted in the chat with them.
                val here = group.members[person]?.friend != true
                KeyChanged(group.name(person, words), number, { approve(person, number) }.takeIf { here })
            }
        }
        for (person in view.waiting) {
            BasicText(words.groupKeys.waitingToBeLetIn(group.name(person, words)),
                Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = style(look.pair.text, 14))
            Button(words.groupKeys.letIn) { letIn(person) }
        }
    }
}

/** Starting the keys again changes them for everyone and cannot be undone, so it asks first (E2E-89). */
@Composable
internal fun StartAgain(trusting: Boolean, restart: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    var asked by rememberSaveable { mutableStateOf(false) }
    if (trusting) BasicText(words.groupKeys.restartTrusts, style = style(look.pair.text, 14))
    if (asked) {
        BasicText(words.groupKeys.restartSure, Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            style = style(look.pair.text, 14))
        Button(words.groupKeys.restartKeys) {
            asked = false
            restart()
        }
        Button(words.common.cancel, secondary = true) { asked = false }
    } else {
        Button(words.groupKeys.restartKeys) { asked = true }
    }
}
