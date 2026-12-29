package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Pictures
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.chats.matches
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.shared.Words

// What a new group's screen and a chat's information share.

/** What the pages say for the codes a group's screens can get (`Scripts/text.ts`), on top of [saySettings]'s. */
internal fun Words.sayGroup(failure: Failure, limits: Map<String, Any> = emptyMap()): String = when (failure.code) {
    "invalid_title" -> errors.invalidTitle(limits.number("nameChars"))
    "no_members" -> errors.noMembers
    "group_too_big", "group_full" -> errors.groupTooBig
    "already_member" -> errors.alreadyMember
    "not_allowed" -> errors.notAllowed
    "leader_must_hand_over" -> errors.leaderMustHandOver
    "banned" -> errors.banned
    "already_requested" -> errors.alreadyRequested
    "invalid_setting" -> errors.invalidSetting
    else -> saySettings(failure, limits)
}

/** A screen over the list or a conversation: its [title], the way [back], and [content], which scrolls. */
@Composable
internal fun BackPage(title: String, back: () -> Unit, onSurface: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    val backWords = LocalWords.current.common.back
    // [onSurface]: the whole page on the surface colour, as the pages' information is (`.info-sheet`).
    Column(Modifier.fillMaxSize().then(if (onSurface) Modifier.background(look.colour(look.pair.surface)) else Modifier)) {
        Row(
            Modifier.topBar().padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(48.dp).clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = back)
                    .semantics { contentDescription = backWords },
                contentAlignment = Alignment.Center,
            ) { Icon(look.colour(look.pair.text), "M15 5l-7 7 7 7") }
            BasicText(title, Modifier.padding(horizontal = 12.dp).semantics { heading() }, style = barTitle())
        }
        Column(
            Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).imePadding().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp), content = content,
        )
    }
}

/**
 * Friends to tick, found by name or Gom ID in what is typed into [typed]. Someone ticked stays ticked while the search hides them
 * (GRP-18).
 */
@Composable
internal fun PickPeople(people: List<Person>, pictures: Pictures, typed: TextFieldState, picked: List<String>, pick: (List<String>) -> Unit) {
    val words = LocalWords.current
    SearchBox(typed, words.chat.addSearch, inset = 0.dp)
    val shown = people.filter { matches("${it.name} ${it.gomId}", typed.text.toString()) }
    val look = LocalLook.current
    val card = RoundedCornerShape(16.dp)
    for (person in shown) {
        Box(Modifier.fillMaxWidth().clip(card).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), card)
            .padding(horizontal = 12.dp)) {
            Tick("${person.name}\n@${person.gomId}", person.gomId in picked, { Avatar(person.name, person.avatar, pictures, 36.dp) }) { on ->
                pick(if (on) picked + person.gomId else picked - person.gomId)
            }
        }
    }
    if (shown.isEmpty()) Hint(words.friends.noMatch)
}
