package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val SEARCH_ICON = arrayOf("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0 -14z", "M20 20l-4-4")

/** The search above a list, named [label] for TalkBack. */
@Composable
fun SearchBox(typed: TextFieldState, label: String = LocalWords.current.common.searchChats, inset: Dp = 12.dp, hint: String = label, gap: Dp = 8.dp) {
    val words = LocalWords.current
    val look = LocalLook.current
    val shape = CircleShape
    BasicTextField(
        typed, Modifier.fillMaxWidth().padding(horizontal = inset, vertical = gap).semantics { contentDescription = label },
        textStyle = style(look.pair.text, 16), lineLimits = TextFieldLineLimits.SingleLine, cursorBrush = SolidColor(look.colour(look.pair.text)),
        decorator = TextFieldDecorator { input ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 40.dp).clip(shape).background(look.colour(look.pair.surface))
                    .border(1.dp, look.colour(look.pair.edge), shape).padding(start = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(look.colour(look.pair.muted), *SEARCH_ICON, size = 20.dp)
                Box(Modifier.weight(1f)) {
                    if (typed.text.isEmpty()) BasicText(hint, style = style(look.pair.muted, 16))
                    input()
                }
                if (typed.text.isNotEmpty()) Box(Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button) { typed.clearText() }
                    .semantics { contentDescription = words.common.close }, contentAlignment = Alignment.Center) {
                    Icon(look.colour(look.pair.text), "M6 6l12 12M18 6L6 18", size = 18.dp)
                }
            }
        },
    )
}

/** "All | Unread" above the chat list (MSG-50). */
@Composable
fun UnreadFilter(unread: Boolean, choose: (Boolean) -> Unit) {
    val words = LocalWords.current
    Box(Modifier.padding(horizontal = 12.dp)) {
        Segments(listOf(false to words.chat.allChats, true to words.chat.unreadChats), unread, choose)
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
        SmallButton(words.common.undo, act = undo)
    }
}

private const val PLUS = "M12 5v14M5 12h14"

/** The round "+" beside the chat list's search (CON-13). */
@Composable
internal fun PlusButton(press: () -> Unit) {
    val look = LocalLook.current
    val said = LocalWords.current.friends.plus
    Box(Modifier.size(44.dp).clip(CircleShape).background(look.colour(look.pair.hover)).clickable(role = Role.Button, onClick = press)
        .semantics { contentDescription = said }, contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.text), PLUS) }
}
