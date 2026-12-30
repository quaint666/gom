package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.groups.Member

/** How many members' pictures the card shows before "more". */
private const val FIRST_MEMBERS = 5

/**
 * A group's card, from its name or picture in the header (GRP-19): picture, name, size, the first members, management for who
 * may, report and leave. What it asks first is the information's own dialogs.
 */
@Composable
internal fun GroupCard(chat: Conversation, gom: Gom, list: List<Member>, edits: Boolean, waiting: Int, face: @Composable () -> Unit,
    rename: () -> Unit, add: () -> Unit, person: (String) -> Unit, members: () -> Unit, manage: () -> Unit, report: () -> Unit,
    leave: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val out = LocalDismiss.current
    val name = titleOf(chat)
    Row(Modifier.fillMaxWidth()) {
        if (edits) Key(words.chat.renameGroup, rename, PENCIL_STROKES)
        Spacer(Modifier.weight(1f))
        Key(words.common.close, { out?.invoke() }, arrayOf("M6 6l12 12M18 6L6 18"))
    }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        face()
        Title(name)
        Hint(words.common.members(chat.memberCount), centred = true)
    }
    if (edits) ButtonRow { Fit { Button(words.chat.addPeople, act = add) } }
    SectionTitle("${words.chat.membersHeading} · ${chat.memberCount}")
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        for (member in list.take(FIRST_MEMBERS)) {
            val tap = if (member.isMe) Modifier else Modifier.clickable(role = Role.Button) { person(member.id) }
                .semantics { contentDescription = member.name }
            Box(Modifier.size(48.dp).clip(CircleShape).then(tap), contentAlignment = Alignment.Center) {
                Avatar(member.name, member.avatar, gom.pictures, 36.dp)
            }
        }
        Box(Modifier.size(48.dp).clip(CircleShape).background(look.colour(look.pair.hover)).clickable(role = Role.Button, onClick = members)
            .semantics { contentDescription = words.chat.seeAllMembers }, contentAlignment = Alignment.Center) {
            Icon(look.colour(look.pair.text), "M5.5 12h.01", "M12 12h.01", "M18.5 12h.01")
        }
    }
    NavGroup {
        if (edits) NavRow(NavIcons.manage, words.chat.manageGroup, value = waiting.takeIf { it > 0 }?.let(words.chat::waitingCount), act = manage)
        NavRow(NavIcons.report, words.common.report, act = report)
        NavRow(NavIcons.leave, words.common.leaveGroup, danger = true, act = leave)
    }
}

@Composable
private fun Key(label: String, act: () -> Unit, strokes: Array<out String>) {
    val look = LocalLook.current
    Box(Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClick = act).semantics { contentDescription = label },
        contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.text), *strokes, size = 20.dp) }
}
