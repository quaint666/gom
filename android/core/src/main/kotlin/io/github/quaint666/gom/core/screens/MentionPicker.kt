package io.github.quaint666.gom.core.screens

import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Pictures
import io.github.quaint666.gom.core.groups.Member
import io.github.quaint666.gom.core.thread.MENTION_ALL
import io.github.quaint666.gom.core.thread.MentionChoice
import io.github.quaint666.gom.core.thread.mentionAt
import io.github.quaint666.gom.core.thread.mentionChoices

/** The "@" list of the message field while it is open: what it offers, which one Enter takes, and what its keys do. */
class Mentioning(val choices: List<MentionChoice>, val lit: Int, val move: (Int) -> Unit, val pick: (MentionChoice) -> Unit,
    val close: () -> Unit) {
    /** The list's keys: true when [event] was one of them. */
    fun takes(event: KeyEvent): Boolean {
        val act: () -> Unit = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_DOWN -> { { move(1) } }
            KeyEvent.KEYCODE_DPAD_UP -> { { move(choices.size - 1) } }
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_TAB -> {
                // The on-screen keyboard's Enter adds a line, as everywhere (MSG-18).
                if (event.flags and KeyEvent.FLAG_SOFT_KEYBOARD != 0 || event.isShiftPressed) return false
                val take = { pick(choices[lit]) }
                take
            }
            KeyEvent.KEYCODE_ESCAPE -> close
            else -> return false
        }
        if (event.action == KeyEvent.ACTION_DOWN) act()
        return true
    }
}

/** The list for what is being written in [writing], or null: the cursor is not after an "@" that begins a word, or nobody fits. */
@Composable
fun rememberMentioning(writing: Writing, members: List<Member>): Mentioning? {
    val everyone = LocalWords.current.chat.mentionAll
    val selection = writing.draft.selection
    val typed = if (selection.collapsed) mentionAt(writing.draft.text, selection.end) else null
    // Where the list was closed by hand, and the choice lit for the "@" at one place.
    var closed by remember(writing) { mutableIntStateOf(-1) }
    var chosen by remember(writing) { mutableStateOf(-1 to 0) }
    if (typed == null || typed.at == closed || members.isEmpty()) return null
    val choices = mentionChoices(members, typed.query, everyone)
    if (choices.isEmpty()) return null
    val lit = if (chosen.first == typed.at) minOf(chosen.second, choices.lastIndex) else 0
    return Mentioning(choices, lit, move = { chosen = typed.at to (lit + it) % choices.size }, close = { closed = typed.at },
        pick = { choice ->
            writing.draft.edit {
                val written = "${choice.written} "
                replace(typed.at, this.selection.end, written)
                this.selection = TextRange(typed.at + written.length)
            }
            choice.member?.let { writing.named(it.id) }
        })
}

@Composable
fun MentionList(mentioning: Mentioning, pictures: Pictures) {
    val words = LocalWords.current
    val look = LocalLook.current
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp).clip(shape).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), shape).heightIn(max = 240.dp).verticalScroll(rememberScrollState())
            .semantics { contentDescription = words.chat.mentionList },
    ) {
        mentioning.choices.forEachIndexed { at, choice ->
            val member = choice.member
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .background(if (at == mentioning.lit) look.colour(look.pair.tint) else Color.Transparent)
                    .selectable(selected = at == mentioning.lit, role = Role.Button) { mentioning.pick(choice) }.padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                if (member != null) Avatar(member.name, member.avatar, pictures, 32.dp)
                BasicText(member?.name ?: "${words.chat.mentionAll} · $MENTION_ALL", style = style(look.pair.text, 16))
            }
        }
    }
}
