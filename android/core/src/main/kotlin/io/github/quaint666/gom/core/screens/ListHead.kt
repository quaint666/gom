package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

private val SEARCH_ICON = arrayOf("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0 -14z", "M20 20l-4-4")

/** The search above a list, named [label] for TalkBack. */
@Composable
fun SearchBox(typed: TextFieldState, label: String = LocalWords.current.common.searchChats) {
    val words = LocalWords.current
    val look = LocalLook.current
    val shape = RoundedCornerShape(8.dp)
    BasicTextField(
        typed, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).semantics { contentDescription = label },
        textStyle = style(look.pair.text, 16), lineLimits = TextFieldLineLimits.SingleLine, cursorBrush = SolidColor(look.colour(look.pair.text)),
        decorator = TextFieldDecorator { input ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(look.colour(look.pair.surface))
                    .border(1.dp, look.colour(look.pair.border), shape).padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(look.colour(look.pair.muted), *SEARCH_ICON, size = 20.dp)
                Box(Modifier.weight(1f)) {
                    if (typed.text.isEmpty()) BasicText(words.common.search, style = style(look.pair.muted, 16))
                    input()
                }
            }
        },
    )
}

/** "All | Unread" above the chat list (MSG-50). */
@Composable
fun UnreadFilter(unread: Boolean, choose: (Boolean) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp).clip(RoundedCornerShape(10.dp)).background(look.colour(look.pair.tint)).padding(3.dp)
        .selectableGroup()) {
        for ((value, label) in listOf(false to words.chat.allChats, true to words.chat.unreadChats)) {
            val chosen = value == unread
            Box(
                Modifier.weight(1f).heightIn(min = 40.dp).clip(RoundedCornerShape(8.dp))
                    .background(if (chosen) look.colour(look.pair.surface) else Color.Transparent)
                    .selectable(selected = chosen, role = Role.RadioButton) { choose(value) },
                contentAlignment = Alignment.Center,
            ) { BasicText(label, style = style(if (chosen) look.pair.text else look.pair.tintText, 14, FontWeight.SemiBold, TextAlign.Center)) }
        }
    }
}

/** "Conversation hidden · Undo", at the foot of the list for a few seconds (MSG-47). */
@Composable
fun HiddenToast(modifier: Modifier, undo: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(
        modifier.fillMaxWidth().padding(12.dp).clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.tint))
            .padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicText(words.chat.hiddenToast, Modifier.weight(1f), style = style(look.pair.tintText, 14))
        LinkWords(words.common.undo, strong = true, act = undo)
    }
}
